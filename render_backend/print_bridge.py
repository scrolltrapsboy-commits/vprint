"""V PRINT tablet bridge.

Job states:
  queued     waiting for the tablet; nothing has been sent to the printer
  printing   the tablet has claimed the job
  completed  the printer itself reported the job finished
  failed     the job did not print (or the printer aborted it)
  unknown    it may or may not have printed; a person has to check the paper
  cancelled  cancelled while still queued

State lives in memory, so run exactly one worker process.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import threading
import time
import uuid
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file
from werkzeug.utils import secure_filename

print_bridge = Blueprint("print_bridge", __name__, url_prefix="/api/print-bridge")
_lock = threading.RLock()
_new_job = threading.Condition(_lock)
MAX_WAIT_SECONDS = 25
_devices: dict[str, dict] = {}
_jobs: dict[str, dict] = {}
_files = Path(os.getenv("BRIDGE_FILES_DIR", "/tmp/vprint-bridge-files"))
_files.mkdir(parents=True, exist_ok=True)

MAX_JOB_BYTES = 50 * 1024 * 1024
ONLINE_SECONDS = 90
QUEUE_TTL_SECONDS = 300      # an unclaimed job must not print hours later
LOST_TABLET_SECONDS = 180    # claimed job, then silence from the tablet
KEEP_JOBS_SECONDS = 24 * 3600
_FINAL = {"completed", "failed", "cancelled"}
_PRINT_TYPES = {".pdf": b"%PDF-", ".png": b"\x89PNG", ".jpg": b"\xff\xd8", ".jpeg": b"\xff\xd8"}


def _same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8", "replace"), b.encode("utf-8", "replace"))


def _bearer() -> str:
    value = request.headers.get("Authorization", "")
    return value[7:].strip() if value.lower().startswith("bearer ") else ""


# ---- device tokens -------------------------------------------------------
# Tokens are signed rather than stored, so a server restart or redeploy does
# not silently unregister the tablet. Changing the secret revokes every tablet.

def _secret() -> bytes:
    return (os.getenv("VPRINT_BRIDGE_TOKEN_SECRET")
            or os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY", "")).encode()


def _sign(payload: str) -> str:
    return hmac.new(_secret(), b"vprint-device:" + payload.encode(), hashlib.sha256).hexdigest()


def _make_token(device_id: str, name: str) -> str:
    payload = device_id + "." + base64.urlsafe_b64encode(name.encode()).decode()
    return payload + "." + _sign(payload)


def _new_device(device_id: str, name: str) -> dict:
    return {"id": device_id, "name": name, "last_seen": time.time(),
            "printer": {"online": False, "detail": "Not checked yet"}}


def _device():
    token = _bearer()
    if not _secret() or token.count(".") != 2:
        return None
    payload, signature = token.rsplit(".", 1)
    if not _same(signature, _sign(payload)):
        return None
    device_id, encoded = payload.split(".")
    with _lock:
        device = _devices.get(device_id)
        if not device:
            name = base64.urlsafe_b64decode(encoded).decode("utf-8", "replace")
            device = _devices[device_id] = _new_device(device_id, name)
        device["last_seen"] = time.time()
        return device


def _admin_ok() -> bool:
    expected = os.getenv("VPRINT_BRIDGE_ADMIN_KEY", "")
    supplied = request.headers.get("X-Admin-Key", "") or _bearer()
    return bool(expected and supplied and _same(supplied, expected))


def _unauthorised():
    return jsonify(error="This tablet is not registered with the server. Register it again."), 401


# ---- job lifecycle -------------------------------------------------------

def _finish(job: dict, state: str, error: str | None = None) -> None:
    job.update(status=state, error=error, message=None, updated_at=time.time())
    if state in _FINAL:
        Path(job["path"]).unlink(missing_ok=True)


def _waiting_reason(job: dict) -> str:
    device = _devices.get(job["device_id"])
    if not device or time.time() - device["last_seen"] >= ONLINE_SECONDS:
        return "the tablet is not connected to the server"
    if not device["printer"].get("online"):
        return "the tablet cannot use the printer: " + str(device["printer"].get("detail", ""))
    return "the tablet did not pick it up"


@print_bridge.before_request
def _sweep():
    now = time.time()
    with _lock:
        busy = {j["device_id"] for j in _jobs.values() if j["status"] == "printing"}
        for job_id, job in list(_jobs.items()):
            device = _devices.get(job["device_id"])
            if job["status"] == "queued" and job["device_id"] in busy:
                job["waiting_since"] = now   # waiting its turn is not a fault
            if job["status"] == "queued" and now - job["waiting_since"] > QUEUE_TTL_SECONDS:
                _finish(job, "failed", f"Not printed: {_waiting_reason(job)}.")
            elif (job["status"] == "printing" and now - job["updated_at"] > LOST_TABLET_SECONDS
                  and (not device or now - device["last_seen"] > LOST_TABLET_SECONDS)):
                _finish(job, "unknown", "Lost contact with the tablet while printing. "
                                        "Check the printer before printing again.")
            elif job["status"] not in {"queued", "printing"} and now - job["updated_at"] > KEEP_JOBS_SECONDS:
                Path(job["path"]).unlink(missing_ok=True)
                del _jobs[job_id]


def _device_job(job: dict) -> dict:
    return {k: job[k] for k in ("id", "copies", "paper", "orientation", "status",
                                "filename", "size", "sha256")}


def _public(job: dict) -> dict:
    result = _device_job(job)
    result["error"] = job.get("error")
    result["message"] = job.get("message")
    if job["status"] == "queued":
        device = _devices.get(job["device_id"])
        if (not device or not device["printer"].get("online")
                or time.time() - device["last_seen"] >= ONLINE_SECONDS):
            result["message"] = "Waiting: " + _waiting_reason(job)
    return result


def _queue(upload, filename: str, suffix: str, device_id: str):
    copies = request.form.get("copies", "1")
    paper = request.form.get("paper", "A4").upper()
    orientation = request.form.get("orientation", "portrait").lower()
    if not copies.isdigit() or not 1 <= int(copies) <= 50:
        return jsonify(error="copies must be between 1 and 50."), 400
    if paper not in {"A4", "LETTER", "4X6"}:
        return jsonify(error="paper must be A4, LETTER or 4X6."), 400
    if orientation not in {"portrait", "landscape"}:
        return jsonify(error="orientation must be portrait or landscape."), 400
    data = upload.read(MAX_JOB_BYTES + 1)
    if len(data) > MAX_JOB_BYTES:
        return jsonify(error="Print file exceeds 50 MB."), 413
    if not data.startswith(_PRINT_TYPES[suffix]):
        return jsonify(error=f"The file is not a valid {suffix[1:].upper()} (it may be corrupted)."), 415
    job_id = str(uuid.uuid4())
    target = _files / (job_id + suffix)
    target.write_bytes(data)
    now = time.time()
    job = {"id": job_id, "device_id": device_id, "filename": filename, "path": str(target),
           "size": len(data), "sha256": hashlib.sha256(data).hexdigest(),
           "copies": int(copies), "paper": paper, "orientation": orientation,
           "status": "queued", "error": None, "message": None,
           "created_at": now, "updated_at": now, "waiting_since": now}
    with _lock:
        _jobs[job_id] = job
        _new_job.notify_all()
        return jsonify(job=_public(job)), 201


# ---- tablet API ----------------------------------------------------------

@print_bridge.get("/health")
def bridge_health():
    with _lock:
        online = sum(1 for d in _devices.values() if time.time() - d["last_seen"] < ONLINE_SECONDS)
        queued = sum(1 for j in _jobs.values() if j["status"] == "queued")
    return jsonify(ok=True, service="vprint-print-bridge", protocol=2,
                   registration_configured=bool(os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY")),
                   admin_configured=bool(os.getenv("VPRINT_BRIDGE_ADMIN_KEY")),
                   devices_online=online, queued_jobs=queued, storage="ephemeral")


@print_bridge.post("/register")
def register_device():
    expected = os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY", "")
    supplied = _bearer()
    if not expected:
        return jsonify(error="Print bridge registration is not configured on the server."), 503
    if not supplied or not _same(supplied, expected):
        return jsonify(error="Invalid registration key."), 401
    body = request.get_json(silent=True) or {}
    device_id = str(uuid.uuid4())
    name = str(body.get("name", "V PRINT tablet"))[:100]
    with _lock:
        _devices[device_id] = _new_device(device_id, name)
    return jsonify(deviceId=device_id, deviceToken=_make_token(device_id, name)), 201


def _set_printer(device: dict, info) -> None:
    if isinstance(info, dict):
        device["printer"] = {"online": bool(info.get("online")),
                             "detail": str(info.get("detail", ""))[:300]}


@print_bridge.post("/heartbeat")
def heartbeat():
    device = _device()
    if not device:
        return _unauthorised()
    with _lock:
        _set_printer(device, (request.get_json(silent=True) or {}).get("printer"))
    return jsonify(ok=True)


@print_bridge.post("/printer-status")
def printer_status():
    device = _device()
    if not device:
        return _unauthorised()
    with _lock:
        _set_printer(device, request.get_json(silent=True))
    return jsonify(ok=True)


@print_bridge.get("/jobs")
def list_device_jobs():
    device = _device()
    if not device:
        return _unauthorised()
    # Long poll: with ?wait=N the reply is held until a job arrives, so an idle
    # tablet makes a couple of requests a minute and still starts at once.
    wait = min(max(request.args.get("wait", 0, type=int), 0), MAX_WAIT_SECONDS)
    end = time.time() + wait

    def pending():
        return [_device_job(j) for j in sorted(_jobs.values(), key=lambda x: x["created_at"])
                if j["device_id"] == device["id"] and j["status"] == "queued"]

    with _lock:
        items = pending()
        while not items and time.time() < end:
            _new_job.wait(end - time.time())
            items = pending()
        device["last_seen"] = time.time()
    return jsonify(jobs=items)


def _own_job(job_id: str):
    """Return (job, None) or (None, error response)."""
    device = _device()
    if not device:
        return None, _unauthorised()
    job = _jobs.get(job_id)
    if not job or job["device_id"] != device["id"]:
        return None, (jsonify(error="Job not found."), 404)
    return job, None


@print_bridge.get("/jobs/<job_id>/download")
def download_job(job_id: str):
    with _lock:
        job, problem = _own_job(job_id)
        if problem:
            return problem
        path = Path(job["path"])
    if not path.is_file():
        return jsonify(error="Job file is missing; upload it again."), 410
    return send_file(path, as_attachment=True, download_name=job["filename"])


@print_bridge.post("/jobs/<job_id>/acknowledge")
def acknowledge_job(job_id: str):
    """Claim a job. The tablet must not print unless this returns 200."""
    with _lock:
        job, problem = _own_job(job_id)
        if problem:
            return problem
        if job["status"] not in {"queued", "printing"}:
            return jsonify(error=f"Job is already {job['status']}; do not print it.",
                           status=job["status"]), 409
        job.update(status="printing", message="Sending to the printer…", updated_at=time.time())
    return jsonify(ok=True, status="printing")


@print_bridge.post("/jobs/<job_id>/progress")
def job_progress(job_id: str):
    with _lock:
        job, problem = _own_job(job_id)
        if problem:
            return problem
        if job["status"] in {"queued", "printing"}:
            body = request.get_json(silent=True) or {}
            job.update(message=str(body.get("message", ""))[:300], updated_at=time.time())
        return jsonify(ok=True, status=job["status"])


def _report(job_id: str, state: str, error: str | None = None):
    with _lock:
        job, problem = _own_job(job_id)
        if problem:
            return problem
        # "unknown" may later be resolved by the tablet; final states never change.
        if job["status"] not in _FINAL:
            _finish(job, state, error)
        return jsonify(ok=True, status=job["status"])


def _reason(default: str) -> str:
    body = request.get_json(silent=True) or {}
    return str(body.get("error") or default)[:1000]


@print_bridge.post("/jobs/<job_id>/complete")
def complete_job(job_id: str):
    return _report(job_id, "completed")


@print_bridge.post("/jobs/<job_id>/failed")
def fail_job(job_id: str):
    return _report(job_id, "failed", _reason("Printer reported failure"))


@print_bridge.post("/jobs/<job_id>/unknown")
def unknown_job(job_id: str):
    return _report(job_id, "unknown", _reason("Outcome unknown; check the printer."))


# ---- website API ---------------------------------------------------------

@print_bridge.get("/available-devices")
def available_devices():
    now = time.time()
    with _lock:
        devices = [{"deviceId": d["id"], "name": d["name"], "online": True,
                    "printer": d["printer"]}
                   for d in sorted(_devices.values(), key=lambda d: -d["last_seen"])
                   if now - d["last_seen"] < ONLINE_SECONDS]
    return jsonify(devices=devices)


def _submit_job_with_key(supplied_key: str):
    expected = os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY", "")
    if not expected or not supplied_key or not _same(supplied_key, expected):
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
        if not device or time.time() - device["last_seen"] >= ONLINE_SECONDS:
            return jsonify(error="The V PRINT tablet is offline. Open V PRINT CONNECT and start the bridge."), 409
        if not device["printer"].get("online"):
            return jsonify(error="The tablet is online but cannot use the printer: "
                                 + device["printer"].get("detail", "")), 409
    return _queue(upload, filename, ".pdf", device_id)


@print_bridge.post("/submit")
def submit_print_job():
    return _submit_job_with_key(request.headers.get("X-Registration-Key", ""))


@print_bridge.post("/submit-web")
def submit_print_job_from_website():
    # The V PRINT UI is hosted in an srcdoc iframe. Browsers may serialize
    # that sandboxed document's Origin as "null" and omit a useful Referer.
    # Sec-Fetch-Site is browser-controlled: require same-origin in that case.
    # A normal document must still present the exact same-host Origin/Referer.
    from urllib.parse import urlparse

    origin = (request.headers.get("Origin") or "").strip()
    referer = (request.headers.get("Referer") or "").strip()
    request_host = (request.host.split(":", 1)[0] or "").lower()
    fetch_site = (request.headers.get("Sec-Fetch-Site") or "").lower()

    if origin and origin.lower() != "null":
        source_host = (urlparse(origin).hostname or "").lower()
        trusted_source = source_host == request_host
    else:
        source_host = (urlparse(referer).hostname or "").lower()
        # Sandboxed srcdoc fetches can have Origin: null and a Referer of
        # about:srcdoc (or no Referer). Accept only browser same-origin
        # requests in that opaque-origin case; cross-site requests are denied.
        trusted_source = source_host == request_host or fetch_site == "same-origin"

    if not trusted_source or (fetch_site and fetch_site not in ("same-origin", "none")):
        return jsonify(error="Print request origin could not be verified."), 403

    # Never expose the registration key to the browser.
    return _submit_job_with_key(os.getenv("VPRINT_BRIDGE_REGISTRATION_KEY", ""))


@print_bridge.get("/public/jobs/<job_id>")
def public_job_status(job_id: str):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return jsonify(error="The server no longer has this job (it may have restarted). "
                                 "Check the printer before printing again."), 404
        return jsonify(job=_public(job))


@print_bridge.post("/public/jobs/<job_id>/cancel")
def public_cancel(job_id: str):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return jsonify(error="Print job not found."), 404
        if job["status"] == "queued":
            _finish(job, "cancelled", "Cancelled before it reached the printer.")
        if job["status"] != "cancelled":
            return jsonify(error="The tablet already has this job; cancel it on the printer.",
                           job=_public(job)), 409
        return jsonify(job=_public(job))


# ---- operator API --------------------------------------------------------

@print_bridge.get("/admin/devices")
def admin_devices():
    if not _admin_ok():
        return jsonify(error="Admin authentication required."), 401
    with _lock:
        return jsonify(devices=list(_devices.values()))


@print_bridge.post("/admin/jobs")
def admin_create_job():
    if not _admin_ok():
        return jsonify(error="Admin authentication required."), 401
    upload = request.files.get("file")
    if not upload or not upload.filename:
        return jsonify(error="Attach a document in the 'file' field."), 400
    filename = secure_filename(upload.filename)
    suffix = Path(filename).suffix.lower()
    if suffix not in _PRINT_TYPES:
        return jsonify(error="Only PDF, PNG, JPG and JPEG files are supported."), 415
    device_id = request.form.get("deviceId", "").strip()
    with _lock:
        if device_id not in _devices:
            return jsonify(error="Unknown deviceId. Register the tablet and fetch /admin/devices first."), 400
    return _queue(upload, filename, suffix, device_id)
