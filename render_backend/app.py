from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import fitz
from flask import Flask, jsonify, request, send_file, send_from_directory
from flask_cors import CORS
from werkzeug.utils import secure_filename
from print_bridge import print_bridge

APP_VERSION = "1.0.0"
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "150"))
JOB_TTL_SECONDS = int(os.getenv("JOB_TTL_SECONDS", "900"))
MAX_SLIDES = int(os.getenv("MAX_SLIDES", "100"))
RENDER_DPI = int(os.getenv("RENDER_DPI", "192"))
MAX_CONCURRENT_JOBS = max(1, int(os.getenv("MAX_CONCURRENT_JOBS", "2")))
ALLOWED_EXTENSIONS = {".ppt", ".pptx"}
FRONTEND_ROOT = Path(os.getenv("FRONTEND_ROOT", "/app/frontend"))
TEMP_ROOT = Path(os.getenv("TEMP_DIR", "/tmp/vprint-jobs"))
TEMP_ROOT.mkdir(parents=True, exist_ok=True)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_MB * 1024 * 1024
origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
CORS(app, resources={r"/*": {"origins": origins}}, methods=["GET", "POST", "OPTIONS"],
     allow_headers=["Content-Type", "Authorization", "X-Requested-With"])

app.register_blueprint(print_bridge)

jobs: dict[str, dict[str, Any]] = {}
jobs_lock = threading.RLock()
slots = threading.BoundedSemaphore(MAX_CONCURRENT_JOBS)


def _soffice() -> str | None:
    return shutil.which("soffice") or shutil.which("libreoffice")


def _public_job(job: dict[str, Any]) -> dict[str, Any]:
    keys = ("job_id", "status", "stage", "stage_progress", "filename", "total_pages",
            "total_slides", "rendered_count", "current_slide", "slide_urls",
            "failed_slides", "message", "error")
    return {key: job.get(key) for key in keys}


def _set_job(job_id: str, **values: Any) -> None:
    with jobs_lock:
        if job_id in jobs:
            jobs[job_id].update(values)
            jobs[job_id]["updated_at"] = time.time()


def _cleanup_expired() -> None:
    now = time.time()
    with jobs_lock:
        expired = [jid for jid, job in jobs.items()
                   if job["status"] in {"completed", "error", "cancelled"}
                   and now - job.get("updated_at", now) > JOB_TTL_SECONDS]
        for jid in expired:
            job = jobs.pop(jid, None)
            if job:
                shutil.rmtree(job["temp_dir"], ignore_errors=True)


def _convert(job_id: str) -> None:
    if not slots.acquire(blocking=False):
        _set_job(job_id, status="error", stage="queue",
                 error="The converter is busy. Please retry in a moment.",
                 message="Server is at its conversion limit.")
        return
    try:
        with jobs_lock:
            job = jobs.get(job_id)
            if not job:
                return
            src = Path(job["source_path"])
            out_dir = Path(job["temp_dir"])
        binary = _soffice()
        if not binary:
            _set_job(job_id, status="error", error="LibreOffice is unavailable on this service.")
            return

        _set_job(job_id, status="converting", stage="pdf_conversion",
                 stage_progress=0, message="Converting presentation to PDF…")
        profile = out_dir / "lo-profile"
        pdf_dir = out_dir / "pdf"
        pdf_dir.mkdir(exist_ok=True)
        command = [binary, "-env:UserInstallation=" + profile.as_uri(), "--headless",
                   "--nologo", "--nodefault", "--nofirststartwizard", "--convert-to",
                   "pdf", "--outdir", str(pdf_dir), str(src)]
        try:
            proc = subprocess.run(command, capture_output=True, text=True, timeout=240)
        except subprocess.TimeoutExpired:
            _set_job(job_id, status="error", error="PowerPoint conversion timed out.")
            return
        pdf_path = pdf_dir / (src.stem + ".pdf")
        if proc.returncode != 0 or not pdf_path.is_file():
            detail = (proc.stderr or proc.stdout or "LibreOffice could not read this presentation.")[-1200:]
            _set_job(job_id, status="error", error=detail)
            return

        with fitz.open(pdf_path) as doc:
            total = doc.page_count
            if total < 1 or total > MAX_SLIDES:
                _set_job(job_id, status="error",
                         error=f"Presentation has {total} slides. Limit is {MAX_SLIDES}.")
                return
            slide_dir = out_dir / "slides"
            slide_dir.mkdir(exist_ok=True)
            urls = []
            failed = []
            for index in range(total):
                with jobs_lock:
                    if jobs.get(job_id, {}).get("abort"):
                        _set_job(job_id, status="cancelled", message="Conversion cancelled.")
                        return
                try:
                    page = doc.load_page(index)
                    pix = page.get_pixmap(matrix=fitz.Matrix(RENDER_DPI / 72, RENDER_DPI / 72),
                                          alpha=False)
                    filename = f"slide_{index + 1:04d}.png"
                    pix.save(str(slide_dir / filename))
                    urls.append(f"/slides/{job_id}/{filename}")
                except Exception:
                    failed.append(index + 1)
                _set_job(job_id, stage="rendering",
                         stage_progress=int((index + 1) * 100 / total),
                         total_pages=total, total_slides=total,
                         rendered_count=len(urls), current_slide=index + 1,
                         slide_urls=list(urls), failed_slides=list(failed),
                         message=f"Rendered slide {index + 1} of {total}.")
        if not urls:
            _set_job(job_id, status="error", error="No slides could be rendered.")
            return
        _set_job(job_id, status="completed", stage="complete", stage_progress=100,
                 total_pages=total, total_slides=total, rendered_count=len(urls),
                 slide_urls=urls, failed_slides=failed,
                 message=f"Completed: {len(urls)} slide(s) rendered.")
    except Exception as exc:
        _set_job(job_id, status="error", error=f"Conversion failed: {type(exc).__name__}")
    finally:
        slots.release()


@app.get("/")
def index():
    return send_from_directory(FRONTEND_ROOT, "index.html")


@app.get("/<path:filename>")
def frontend_assets(filename: str):
    # Keep API routes above this catch-all; serve only files bundled with the frontend.
    return send_from_directory(FRONTEND_ROOT, filename)


@app.get("/health")
def health():
    binary = _soffice()
    return jsonify({"ok": bool(binary), "service": "vprint-render-backend",
                    "version": APP_VERSION, "libreoffice": bool(binary)}), (200 if binary else 503)


@app.post("/convert")
def convert():
    _cleanup_expired()
    upload = request.files.get("file")
    if not upload or not upload.filename:
        return jsonify({"error": "Upload a PowerPoint file using the 'file' field."}), 400
    safe_name = secure_filename(upload.filename)
    suffix = Path(safe_name).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        return jsonify({"error": "Only .ppt and .pptx files are supported."}), 415

    job_id = str(uuid.uuid4())
    job_dir = TEMP_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=False)
    source = job_dir / ("upload" + suffix)
    upload.save(source)
    now = time.time()
    job = {"job_id": job_id, "filename": safe_name, "status": "queued",
           "stage": "upload", "stage_progress": 0, "total_pages": 0,
           "total_slides": 0, "rendered_count": 0, "current_slide": 0,
           "slide_urls": [], "failed_slides": [], "message": "Conversion queued.",
           "error": None, "created_at": now, "updated_at": now,
           "temp_dir": str(job_dir), "source_path": str(source), "abort": False}
    with jobs_lock:
        jobs[job_id] = job
    threading.Thread(target=_convert, args=(job_id,), daemon=True).start()
    return jsonify({"job_id": job_id, "status": "queued",
                    "message": "Conversion started. Poll /status/<job_id>."}), 202


@app.get("/status/<job_id>")
def status(job_id: str):
    _cleanup_expired()
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            return jsonify({"job_id": job_id, "status": "not_found",
                            "error": "Job not found or expired."}), 404
        return jsonify(_public_job(job))


@app.get("/slides/<job_id>/<filename>")
def slide(job_id: str, filename: str):
    if not re.fullmatch(r"slide_\d{4}\.png", filename):
        return jsonify({"error": "Invalid slide filename."}), 400
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            return jsonify({"error": "Job not found or expired."}), 404
        path = Path(job["temp_dir"]) / "slides" / filename
    if not path.is_file():
        return jsonify({"error": "Slide not ready or not found."}), 404
    return send_file(path, mimetype="image/png", conditional=True, max_age=60)


@app.post("/cancel/<job_id>")
def cancel(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            return jsonify({"error": "Job not found or expired."}), 404
        if job["status"] in {"completed", "error", "cancelled"}:
            return jsonify({"job_id": job_id, "status": job["status"]}), 200
        job["abort"] = True
        job["updated_at"] = time.time()
    return jsonify({"job_id": job_id, "status": "cancelling"}), 202


@app.get("/list")
def list_jobs():
    _cleanup_expired()
    with jobs_lock:
        items = sorted(jobs.values(), key=lambda j: j["created_at"], reverse=True)
        return jsonify({"jobs": [{k: j.get(k) for k in
            ("job_id", "filename", "status", "stage", "total_pages",
             "rendered_count", "message", "created_at")} for j in items]})


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": f"File exceeds the {MAX_UPLOAD_MB} MB upload limit."}), 413


@app.errorhandler(500)
def server_error(_error):
    return jsonify({"error": "Unexpected server error."}), 500
