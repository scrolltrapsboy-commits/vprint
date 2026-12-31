from __future__ import annotations

import hmac
import os
import secrets
import threading
import time
import uuid
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file
from werkzeug.utils import secure_filename

print_bridge = Blueprint("print_bridge", __name__, url_prefix="/api/print-bridge")
_lock = threading.RLock()
_devices: dict[str, dict] = {}
_jobs: dict[str, dict] = {}
_files = Path(os.getenv("BRIDGE_FILES_DIR", "/tmp/vprint-bridge-files"))
_files.mkdir(parents=True, exist_ok=True)
MAX_JOB_BYTES = 50 * 1024 * 1024
_ALLOWED = {".pdf", ".png", ".jpg", ".jpeg"}


def _bearer() -> str:
    value = request.headers.get("Authorization", "")
    return value[7:].strip() if value.lower().startswith("bearer ") else ""


def _device():
    token = _bearer()
    with _lock:
        for device in _devices.values():
            if hmac.compare_digest(token, device["token"]):
                return device
    return None


def _admin_ok() -> bool:
    expected = os.getenv("VPRINT_BRIDGE_ADMIN_KEY", "")
    supplied = request.headers.get("X-Admin-Key", "") or _bearer()
    return bool(expected and supplied and hmac.compare_digest(supplied, expected))


def _job_public(job: dict) -> dict:
    return {k: job[k] for k in ("id", "copies", "paper", "orientation", "status", "filename")}


@print_bridge.get("/health")
def bridge_health():
    return jsonify({
        "ok": True,
        "service": "vprint-print-bridge",
        "registration_configured": bool(os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY")),
        "admin_configured": bool(os.getenv("VPRINT_BRIDGE_ADMIN_KEY")),
        "devices_online": sum(1 for d in _devices.values() if time.time() - d["last_seen"] < 90),
        "queued_jobs": sum(1 for j in _jobs.values() if j["status"] == "queued"),
        "storage": "ephemeral"
    })


@print_bridge.post("/register")
def register_device():
    expected = os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY", "")
    supplied = _bearer()
    if not expected:
        return jsonify(error="Print bridge registration is not configured on the server."), 503
    if not supplied or not hmac.compare_digest(supplied, expected):
        return jsonify(error="Invalid registration key."), 401
    body = request.get_json(silent=True) or {}
    device_id = str(uuid.uuid4())
    token = secrets.token_urlsafe(36)
    with _lock:
        _devices[device_id] = {
            "id": device_id, "name": str(body.get("name", "V PRINT tablet"))[:100],
            "token": token, "last_seen": time.time(), "printer": {"online": False, "detail": "Not checked"}
        }
    return jsonify(deviceId=device_id, deviceToken=token), 201


@print_bridge.post("/heartbeat")
def heartbeat():
    device = _device()
    if not device:
        return jsonify(error="Unknown or revoked device token."), 401
    body = request.get_json(silent=True) or {}
    with _lock:
        device["last_seen"] = time.time()
        if isinstance(body.get("printer"), dict):
            device["printer"] = body["printer"]
    return jsonify(ok=True)


@print_bridge.post("/printer-status")
def printer_status():
    device = _device()
    if not device:
        return jsonify(error="Unknown or revoked device token."), 401
    with _lock:
        device["last_seen"] = time.time()
        device["printer"] = request.get_json(silent=True) or {}
    return jsonify(ok=True)


@print_bridge.get("/jobs")
def list_device_jobs():
    device = _device()
    if not device:
        return jsonify(error="Unknown or revoked device token."), 401
    with _lock:
        device["last_seen"] = time.time()
        items = [_job_public(j) for j in sorted(_jobs.values(), key=lambda x: x["created_at"])
                 if j["device_id"] == device["id"] and j["status"] == "queued"]
    return jsonify(jobs=items)


@print_bridge.get("/jobs/<job_id>/download")
def download_job(job_id: str):
    device = _device()
    if not device:
        return jsonify(error="Unknown or revoked device token."), 401
    with _lock:
        job = _jobs.get(job_id)
        if not job or job["device_id"] != device["id"]:
            return jsonify(error="Job not found."), 404
        path = Path(job["path"])
    if not path.is_file():
        return jsonify(error="Job file is missing; upload it again."), 410
    return send_file(path, as_attachment=True, download_name=job["filename"])


def _update_job(job_id: str, state: str, error: str | None = None):
    device = _device()
    if not device:
        return jsonify(error="Unknown or revoked device token."), 401
    with _lock:
        job = _jobs.get(job_id)
        if not job or job["device_id"] != device["id"]:
            return jsonify(error="Job not found."), 404
        if job["status"] in {"completed", "failed"}:
            return jsonify(ok=True, status=job["status"])
        job["status"] = state
        job["updated_at"] = time.time()
        if error:
            job["error"] = str(error)[:1000]
    return jsonify(ok=True, status=state)


@print_bridge.post("/jobs/<job_id>/acknowledge")
def acknowledge_job(job_id: str):
    return _update_job(job_id, "printing")


@print_bridge.post("/jobs/<job_id>/complete")
def complete_job(job_id: str):
    return _update_job(job_id, "completed")


@print_bridge.post("/jobs/<job_id>/failed")
def fail_job(job_id: str):
    body = request.get_json(silent=True) or {}
    return _update_job(job_id, "failed", body.get("error", "Printer reported failure"))



@print_bridge.get("/available-devices")
def available_devices():
    now = time.time()
    with _lock:
        devices = [{
            "deviceId": d["id"],
            "name": d["name"],
            "online": now - d["last_seen"] < 90,
            "printer": d.get("printer", {})
        } for d in _devices.values() if now - d["last_seen"] < 90]
    return jsonify(devices=devices)


@print_bridge.post("/submit")
def submit_print_job():
    expected = os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY", "")
    supplied = request.headers.get("X-Registration-Key", "")
    if not expected or not supplied or not hmac.compare_digest(supplied, expected):
        return jsonify(error="Invalid print submission key."), 401
    upload = request.files.get("file")
    if not upload or not upload.filename:
        return jsonify(error="Attach the generated print PDF in the 'file' field."), 400
    filename = secure_filename(upload.filename)
    if Path(filename).suffix.lower() != ".pdf":
        return jsonify(error="The print bridge accepts a PDF print document."), 415
    device_id = request.form.get("deviceId", "").strip()
    with _lock:
        device = _devices.get(device_id)
        if not device or time.time() - device["last_seen"] >= 90:
            return jsonify(error="The selected V PRINT tablet is offline. Open V PRINT CONNECT and start the bridge."), 409
    copies = request.form.get("copies", "1")
    paper = request.form.get("paper", "A4").upper()
    orientation = request.form.get("orientation", "portrait").lower()
    if not copies.isdigit() or not 1 <= int(copies) <= 50:
        return jsonify(error="copies must be between 1 and 50."), 400
    if paper not in {"A4", "LETTER", "4X6"} or orientation not in {"portrait", "landscape"}:
        return jsonify(error="Invalid paper or orientation."), 400
    job_id = str(uuid.uuid4())
    target = _files / (job_id + ".pdf")
    upload.save(target)
    if target.stat().st_size > MAX_JOB_BYTES:
        target.unlink(missing_ok=True)
        return jsonify(error="Print file exceeds 50 MB."), 413
    job = {"id": job_id, "device_id": device_id, "filename": filename, "path": str(target),
           "copies": int(copies), "paper": paper, "orientation": orientation,
           "status": "queued", "created_at": time.time(), "updated_at": time.time()}
    with _lock:
        _jobs[job_id] = job
    return jsonify(job=_job_public(job)), 201


@print_bridge.get("/public/jobs/<job_id>")
def public_job_status(job_id: str):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return jsonify(error="Print job not found."), 404
        result = _job_public(job)
        result["error"] = job.get("error")
    return jsonify(job=result)


@print_bridge.get("/admin/devices")
def admin_devices():
    if not _admin_ok():
        return jsonify(error="Admin authentication required."), 401
    with _lock:
        devices = [{k: v for k, v in d.items() if k != "token"} for d in _devices.values()]
    return jsonify(devices=devices)


@print_bridge.post("/admin/jobs")
def admin_create_job():
    if not _admin_ok():
        return jsonify(error="Admin authentication required."), 401
    upload = request.files.get("file")
    if not upload or not upload.filename:
        return jsonify(error="Attach a document in the 'file' field."), 400
    filename = secure_filename(upload.filename)
    suffix = Path(filename).suffix.lower()
    if suffix not in _ALLOWED:
        return jsonify(error="Only PDF, PNG, JPG and JPEG files are supported."), 415
    device_id = request.form.get("deviceId", "").strip()
    with _lock:
        if device_id not in _devices:
            return jsonify(error="Unknown deviceId. Register the tablet and fetch /admin/devices first."), 400
    copies = request.form.get("copies", "1")
    paper = request.form.get("paper", "A4").upper()
    orientation = request.form.get("orientation", "portrait").lower()
    if not copies.isdigit() or not 1 <= int(copies) <= 50:
        return jsonify(error="copies must be between 1 and 50."), 400
    if paper not in {"A4", "LETTER", "4X6"}:
        return jsonify(error="paper must be A4, LETTER or 4X6."), 400
    if orientation not in {"portrait", "landscape"}:
        return jsonify(error="orientation must be portrait or landscape."), 400
    job_id = str(uuid.uuid4())
    target = _files / (job_id + suffix)
    upload.save(target)
    if target.stat().st_size > MAX_JOB_BYTES:
        target.unlink(missing_ok=True)
        return jsonify(error="Print file exceeds 50 MB."), 413
    job = {"id": job_id, "device_id": device_id, "filename": filename, "path": str(target),
           "copies": int(copies), "paper": paper, "orientation": orientation,
           "status": "queued", "created_at": time.time(), "updated_at": time.time()}
    with _lock:
        _jobs[job_id] = job
    return jsonify(job=_job_public(job)), 201
