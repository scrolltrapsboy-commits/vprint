"""
V PRINT — Production-Grade PowerPoint to 4K Image Converter Server

Converts PPT/PPTX files to high-resolution PNG images using:
  - LibreOffice headless (PPT/PPTX -> PDF)
  - PyMuPDF (PDF -> 4K PNG at 3840×2160)
  - Polling-based progress via /status/<job_id> endpoint
  - Auto-cleanup of temp files after configurable timeout

Usage:
  python ppt_converter_server.py
  python ppt_converter_server.py --port 5000
  python ppt_converter_server.py --host 0.0.0.0
  python ppt_converter_server.py --timeout 600
"""

from __future__ import annotations

import argparse
import atexit
import base64
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import fitz  # PyMuPDF
from flask import Flask, jsonify, request, send_file
from flask_cors import CORS

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

DEFAULT_PORT = 5000
DEFAULT_HOST = "127.0.0.1"
DEFAULT_TIMEOUT = 600  # seconds before temp files are cleaned up
MAX_RETRIES_PER_SLIDE = 2
MAX_FILE_SIZE_MB = 500
SUPPORTED_EXTENSIONS = {".ppt", ".pptx"}
RENDER_DPI = 384  # ~4K for a standard slide (384 DPI * 10" = 3840px width)
OUTPUT_FORMAT = "png"
POLLING_INTERVAL = 0.3  # seconds between status updates during conversion

# ---------------------------------------------------------------------------
# Global state
# ---------------------------------------------------------------------------

running_jobs: dict[str, dict[str, Any]] = {}
cleanup_timers: dict[str, threading.Timer] = {}
job_locks: dict[str, threading.Lock] = {}

# ---------------------------------------------------------------------------
# App setup
# ---------------------------------------------------------------------------

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_SIZE_MB * 1024 * 1024
CORS(app, resources={r"/*": {"origins": "*"}})

# ---------------------------------------------------------------------------
# LibreOffice detection
# ---------------------------------------------------------------------------


def _find_soffice() -> str | None:
    """Find soffice/libreoffice binary via PATH or common install locations."""
    if found := shutil.which("soffice"):
        return found
    if found := shutil.which("libreoffice"):
        return found

    common_paths = [
        "C:/Program Files/LibreOffice/program/soffice.exe",
        "C:/Program Files (x86)/LibreOffice/program/soffice.exe",
        os.path.expanduser("~/AppData/Local/LibreOffice/program/soffice.exe"),
        os.path.expanduser("~/AppData/Local/Programs/LibreOffice/program/soffice.exe"),
    ]
    for p in common_paths:
        if os.path.isfile(p):
            return p
    return None


def _soffice_version() -> str:
    soffice = _find_soffice()
    if not soffice:
        return "not found"
    try:
        proc = subprocess.run(
            [soffice, "--version"],
            capture_output=True, text=True, timeout=10
        )
        return proc.stdout.strip() or proc.stderr.strip() or "unknown"
    except Exception:
        return "unknown"


def _update_job(job_id: str, **kwargs) -> None:
    """Thread-safe update of a job's fields."""
    job = running_jobs.get(job_id)
    if job:
        lock = job_locks.setdefault(job_id, threading.Lock())
        with lock:
            job.update(kwargs)
            job["_updated_at"] = time.time()

# ---------------------------------------------------------------------------
# PDF -> 4K PNG rendering
# ---------------------------------------------------------------------------


def _render_pdf_page_to_png(pdf_path: Path, page_num: int, dpi: int = RENDER_DPI) -> bytes | None:
    """Render a single PDF page to a high-res PNG byte buffer."""
    for attempt in range(MAX_RETRIES_PER_SLIDE + 1):
        try:
            doc = fitz.open(pdf_path)
            page = doc[page_num]
            matrix = fitz.Matrix(dpi / 72, dpi / 72)
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            png_bytes = pix.tobytes(OUTPUT_FORMAT)
            doc.close()
            return png_bytes
        except Exception:
            if attempt < MAX_RETRIES_PER_SLIDE:
                time.sleep(0.5)
                continue
            return None
    return None


def _render_pdf_page_to_file(pdf_path: Path, page_num: int, output_dir: Path) -> str | None:
    """Render a single PDF page to a PNG file. Returns the file path or None."""
    png_bytes = _render_pdf_page_to_png(pdf_path, page_num)
    if png_bytes is None:
        return None
    output_path = output_dir / f"slide_{page_num + 1:04d}.png"
    output_path.write_bytes(png_bytes)
    return str(output_path)


# ---------------------------------------------------------------------------
# Full conversion pipeline
# ---------------------------------------------------------------------------


def _convert_pptx_to_pdf(soffice: str, src_path: Path, output_dir: Path) -> Path | None:
    """Convert PPT/PPTX to PDF using LibreOffice headless."""
    pdf_path = output_dir / "converted.pdf"
    expected_pdf = src_path.with_suffix(".pdf")

    cmd = [
        soffice,
        "--headless",
        "--norestore",
        "--nofirststartwizard",
        "--convert-to",
        "pdf",
        "--outdir",
        str(output_dir),
        str(src_path),
    ]
    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, timeout=180,
        )
        if proc.returncode != 0:
            return None
        if expected_pdf.exists():
            shutil.move(str(expected_pdf), str(pdf_path))
            return pdf_path
        fallback = output_dir / f"{src_path.stem}.pdf"
        if fallback.exists():
            shutil.move(str(fallback), str(pdf_path))
            return pdf_path
        return None
    except subprocess.TimeoutExpired:
        return None
    except Exception:
        return None


def _run_conversion(job_id: str, src_path: Path, timeout: int) -> None:
    """Run the full conversion pipeline in a background thread.
    
    Progress is written to the job dict and read by the /status/<job_id>
    endpoint via polling. No WebSocket needed.
    """
    job = running_jobs.get(job_id)
    if not job:
        return

    try:
        soffice = _find_soffice()
        if not soffice:
            _update_job(job_id, status="error",
                        error="LibreOffice not found on the server")
            return

        # Step 1: Convert to PDF
        _update_job(job_id, status="converting",
                     stage="pdf_conversion",
                     stage_progress=0,
                     message="Converting presentation to PDF…")

        pdf_path = _convert_pptx_to_pdf(soffice, src_path, Path(job["temp_dir"]))
        if not pdf_path or not pdf_path.exists():
            _update_job(job_id, status="error",
                         error="Failed to convert presentation to PDF")
            return

        _update_job(job_id, stage_progress=50,
                     message="PDF conversion complete. Rendering slides…")

        # Step 2: Count pages
        try:
            pdf_doc = fitz.open(pdf_path)
            total_pages = pdf_doc.page_count
            pdf_doc.close()
        except Exception as ex:
            _update_job(job_id, status="error",
                         error=f"Failed to read converted PDF: {ex}")
            return

        if total_pages == 0:
            _update_job(job_id, status="error",
                         error="Converted PDF has no pages")
            return

        _update_job(job_id, total_pages=total_pages, stage="rendering",
                     stage_progress=0,
                     message=f"Rendering {total_pages} slide(s) at 4K…")

        # Step 3: Render each page to a PNG file
        output_dir = Path(job["temp_dir"]) / "slides"
        output_dir.mkdir(parents=True, exist_ok=True)

        slide_urls: list[str] = []
        failed_slides: list[int] = []

        for page_idx in range(total_pages):
            # Check for abort
            if job.get("abort"):
                _update_job(job_id, status="aborted",
                             message="Conversion cancelled by user")
                return

            file_path = _render_pdf_page_to_file(pdf_path, page_idx, output_dir)
            if file_path:
                filename = f"slide_{page_idx + 1:04d}.png"
                slide_urls.append(f"/slides/{job_id}/{filename}")
                rendered = len(slide_urls)
            else:
                failed_slides.append(page_idx + 1)
                rendered = len(slide_urls)

            progress_pct = int(((page_idx + 1) / total_pages) * 100)
            _update_job(job_id,
                         stage_progress=progress_pct,
                         rendered_count=rendered,
                         failed_slides=list(failed_slides),
                         current_slide=page_idx + 1,
                         message=f"Rendered slide {page_idx + 1} of {total_pages}")

        if len(slide_urls) == 0:
            _update_job(job_id, status="error",
                         error="All slides failed to render")
            return

        # Step 4: Finalize
        _update_job(job_id,
                     status="completed",
                     stage="complete",
                     stage_progress=100,
                     total_slides=total_pages,
                     rendered_count=len(slide_urls),
                     slide_urls=slide_urls,
                     failed_slides=failed_slides,
                     message=f"Completed — {len(slide_urls)} slide(s) rendered")

        # Schedule cleanup
        _schedule_cleanup(job_id, timeout)

    except Exception as ex:
        _update_job(job_id, status="error", error=str(ex))


def _schedule_cleanup(job_id: str, timeout: int) -> None:
    """Schedule cleanup of temp files after the timeout.
    
    Uses a staggered approach: marks the job for cleanup immediately,
    but only deletes files after the timeout from completion.
    """

    def cleanup():
        job = running_jobs.pop(job_id, None)
        lock = job_locks.pop(job_id, None)
        if job and "temp_dir" in job:
            try:
                shutil.rmtree(job["temp_dir"], ignore_errors=True)
            except Exception:
                pass
        cleanup_timers.pop(job_id, None)

    timer = threading.Timer(timeout, cleanup)
    timer.daemon = True
    timer.start()
    cleanup_timers[job_id] = timer


def _cancel_cleanup(job_id: str) -> None:
    """Cancel a pending cleanup timer."""
    timer = cleanup_timers.pop(job_id, None)
    if timer:
        timer.cancel()

# ---------------------------------------------------------------------------
# API Routes
# ---------------------------------------------------------------------------


@app.route("/health", methods=["GET"])
def health():
    """Health check endpoint. Verifies LibreOffice is available."""
    soffice = _find_soffice()
    if not soffice:
        return jsonify({
            "ok": False,
            "error": "LibreOffice (soffice) not found",
            "version": None,
        }), 500
    return jsonify({
        "ok": True,
        "soffice": soffice,
        "version": _soffice_version(),
    }), 200


@app.route("/convert", methods=["POST"])
def convert():
    """Upload a PPT/PPTX file and start conversion.

    Returns a job_id immediately. The client polls /status/<job_id>
    for progress updates.
    """
    upload = request.files.get("file")
    if not upload or not upload.filename:
        return jsonify({"error": "No file uploaded"}), 400

    suffix = Path(upload.filename).suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        return jsonify({
            "error": f"Unsupported format '{suffix}'. Only PPT and PPTX are supported."
        }), 400

    temp_dir = Path(tempfile.mkdtemp(prefix="ppt_convert_"))
    src_path = temp_dir / upload.filename
    upload.save(src_path)

    job_id = str(uuid.uuid4())

    job: dict[str, Any] = {
        "job_id": job_id,
        "filename": upload.filename,
        "status": "queued",
        "stage": "upload",
        "stage_progress": 0,
        "temp_dir": str(temp_dir),
        "src_path": str(src_path),
        "total_pages": 0,
        "total_slides": 0,
        "rendered_count": 0,
        "current_slide": 0,
        "slide_urls": [],
        "failed_slides": [],
        "message": "Queued for conversion",
        "error": None,
        "created_at": time.time(),
        "_updated_at": time.time(),
    }
    running_jobs[job_id] = job
    job_locks[job_id] = threading.Lock()

    timeout = request.args.get("timeout", DEFAULT_TIMEOUT, type=int)
    thread = threading.Thread(
        target=_run_conversion,
        args=(job_id, src_path, timeout),
        daemon=True,
    )
    thread.start()

    return jsonify({
        "job_id": job_id,
        "status": "queued",
        "message": "Conversion started. Poll /status/<job_id> for progress.",
    }), 202


@app.route("/status/<job_id>", methods=["GET"])
def job_status(job_id: str):
    """Poll the current status of a conversion job."""
    job = running_jobs.get(job_id)
    if not job:
        return jsonify({
            "job_id": job_id,
            "status": "cleaned_up",
            "error": "Job not found — temp files have been cleaned up",
        }), 404

    return jsonify({
        "job_id": job_id,
        "status": job["status"],
        "stage": job.get("stage", ""),
        "stage_progress": job.get("stage_progress", 0),
        "filename": job.get("filename"),
        "total_pages": job.get("total_pages", 0),
        "total_slides": job.get("total_slides", 0),
        "rendered_count": job.get("rendered_count", 0),
        "current_slide": job.get("current_slide", 0),
        "slide_urls": job.get("slide_urls", []),
        "failed_slides": job.get("failed_slides", []),
        "message": job.get("message", ""),
        "error": job.get("error"),
    }), 200


@app.route("/slides/<job_id>/<filename>", methods=["GET"])
def serve_slide(job_id: str, filename: str):
    """Serve a rendered slide image from the temp directory."""
    job = running_jobs.get(job_id)
    if not job:
        return jsonify({"error": "Job not found"}), 404

    slides_dir = Path(job["temp_dir"]) / "slides"
    file_path = slides_dir / filename

    # Security: prevent path traversal
    try:
        file_path = file_path.resolve()
        slides_dir = slides_dir.resolve()
        if not str(file_path).startswith(str(slides_dir)):
            return jsonify({"error": "Invalid path"}), 403
    except Exception:
        return jsonify({"error": "Invalid path"}), 403

    if not file_path.exists():
        return jsonify({"error": "Slide file not found"}), 404

    return send_file(str(file_path), mimetype="image/png")


@app.route("/cancel/<job_id>", methods=["POST"])
def cancel_job(job_id: str):
    """Cancel a running conversion job."""
    job = running_jobs.get(job_id)
    if not job:
        return jsonify({"error": "Job not found"}), 404

    job["abort"] = True
    return jsonify({"job_id": job_id, "status": "cancelling"}), 200


@app.route("/list", methods=["GET"])
def list_jobs():
    """List active conversion jobs."""
    jobs_list = []
    for job_id, job in list(running_jobs.items()):
        jobs_list.append({
            "job_id": job_id,
            "filename": job.get("filename"),
            "status": job["status"],
            "stage": job.get("stage", ""),
            "total_pages": job.get("total_pages", 0),
            "rendered_count": job.get("rendered_count", 0),
            "message": job.get("message", ""),
            "created_at": job.get("created_at", 0),
        })
    # Sort newest first
    jobs_list.sort(key=lambda j: j["created_at"], reverse=True)
    return jsonify({"jobs": jobs_list}), 200

# ---------------------------------------------------------------------------
# Startup helpers
# ---------------------------------------------------------------------------


def _find_available_port(start: int, max_attempts: int = 10) -> int:
    """Find an available port starting from `start`."""
    import socket

    for port in range(start, start + max_attempts):
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.bind(("0.0.0.0", port))
            sock.close()
            return port
        except OSError:
            continue
    return start


def _cleanup_all():
    """Cleanup all temp directories on exit."""
    for job_id, job in list(running_jobs.items()):
        if "temp_dir" in job:
            try:
                shutil.rmtree(job["temp_dir"], ignore_errors=True)
            except Exception:
                pass
    running_jobs.clear()
    job_locks.clear()
    cleanup_timers.clear()

atexit.register(_cleanup_all)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="V PRINT PowerPoint to 4K Image Converter Server"
    )
    parser.add_argument("--host", default=DEFAULT_HOST,
                        help=f"Host (default: {DEFAULT_HOST})")
    parser.add_argument("--port", type=int, default=0,
                        help=f"Port (default: auto-detect from {DEFAULT_PORT})")
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT,
                        help=f"Temp file cleanup timeout in seconds (default: {DEFAULT_TIMEOUT})")
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    soffice = _find_soffice()
    if not soffice:
        print("ERROR: LibreOffice (soffice) not found.")
        print("Install LibreOffice from: https://www.libreoffice.org/download/")
        print("Or ensure 'soffice' is in your PATH.")
        raise SystemExit(1)

    port = args.port
    if port == 0:
        port = _find_available_port(DEFAULT_PORT)

    print(f"[OK] LibreOffice: {soffice}")
    print(f"[OK] Version: {_soffice_version()}")
    print(f"")
    print(f"[OK] Starting converter server on http://{args.host}:{port}")
    print(f"[OK] Progress via: GET http://{args.host}:{port}/status/<job_id>")
    print(f"[OK] Temp file cleanup timeout: {args.timeout}s")
    print(f"[OK] Supported formats: {', '.join(SUPPORTED_EXTENSIONS)}")
    print(f"[OK] Render resolution: ~{RENDER_DPI} DPI (4K for standard slides)")

    app.run(
        host=args.host,
        port=port,
        debug=False,
    )


if __name__ == "__main__":
    main()
