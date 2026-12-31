from __future__ import annotations

import base64
import shutil
import subprocess
import tempfile
from pathlib import Path

import fitz  # PyMuPDF
from flask import Flask, jsonify, request
from flask_cors import CORS

app = Flask(__name__)
CORS(app)


def _find_soffice() -> str | None:
    return shutil.which("soffice") or shutil.which("libreoffice")


def _pdf_pages_to_data_urls(pdf_path: Path) -> list[str]:
    out: list[str] = []
    with fitz.open(pdf_path) as doc:
        for page in doc:
            pix = page.get_pixmap(matrix=fitz.Matrix(1.6, 1.6), alpha=False)
            png_bytes = pix.tobytes("png")
            b64 = base64.b64encode(png_bytes).decode("ascii")
            out.append(f"data:image/png;base64,{b64}")
    return out


@app.get("/health")
def health() -> tuple[str, int]:
    soffice = _find_soffice()
    if not soffice:
        return jsonify({"ok": False, "error": "LibreOffice (soffice) not found in PATH"}), 500
    return jsonify({"ok": True, "soffice": soffice}), 200


@app.post("/convert-legacy")
def convert_legacy() -> tuple[str, int]:
    upload = request.files.get("file")
    if not upload or not upload.filename:
        return jsonify({"error": "Missing uploaded file"}), 400

    suffix = Path(upload.filename).suffix.lower()
    if suffix not in {".doc", ".ppt", ".docx", ".pptx"}:
        return jsonify({"error": "Only .doc/.ppt/.docx/.pptx are supported by this endpoint"}), 400

    soffice = _find_soffice()
    if not soffice:
        return jsonify({"error": "LibreOffice (soffice) not found in PATH"}), 500

    with tempfile.TemporaryDirectory(prefix="legacy_convert_") as td:
        tmpdir = Path(td)
        src_path = tmpdir / upload.filename
        upload.save(src_path)

        cmd = [
            soffice,
            "--headless",
            "--norestore",
            "--convert-to",
            "pdf",
            "--outdir",
            str(tmpdir),
            str(src_path),
        ]

        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            return (
                jsonify(
                    {
                        "error": "LibreOffice conversion failed",
                        "details": proc.stderr.strip() or proc.stdout.strip() or "Unknown error",
                    }
                ),
                500,
            )

        pdf_path = src_path.with_suffix(".pdf")
        if not pdf_path.exists():
            return jsonify({"error": "Converted PDF not found"}), 500

        try:
            pages = _pdf_pages_to_data_urls(pdf_path)
        except Exception as ex:
            return jsonify({"error": "Failed to render converted PDF", "details": str(ex)}), 500

    return jsonify({"pages": pages}), 200


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
