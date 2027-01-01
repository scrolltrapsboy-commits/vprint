"""Run: pytest render_backend/tests"""
import importlib
import io
import os
import sys

import pytest
from flask import Flask

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
B = "/api/print-bridge"


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("VPRINT_BRIDGE_REGISTRATION_KEY", "k")
    monkeypatch.setenv("BRIDGE_FILES_DIR", str(tmp_path))
    import print_bridge
    pb = importlib.reload(print_bridge)
    app = Flask("t")
    app.register_blueprint(pb.print_bridge)
    c = app.test_client()
    reg = c.post(B + "/register", headers={"Authorization": "Bearer k"}, json={"name": "t"}).get_json()
    auth = {"Authorization": "Bearer " + reg["deviceToken"]}
    online = {"printer": {"online": True, "detail": "Ready"}}
    c.post(B + "/heartbeat", headers=auth, json=online)

    def submit():
        r = c.post(B + "/submit", headers={"X-Registration-Key": "k"},
                   data={"deviceId": reg["deviceId"], "file": (io.BytesIO(b"%PDF-1.4"), "a.pdf")})
        return r.get_json()["job"]["id"]

    def state(job):
        return c.get(B + "/public/jobs/" + job).get_json()["job"]

    return pb, c, auth, reg, submit, state


def age(pb, job, seconds):
    for k in ("created_at", "updated_at", "waiting_since"):
        pb._jobs[job][k] -= seconds


def test_unclaimed_job_expires_and_cannot_be_claimed(env):
    pb, c, auth, _, submit, state = env
    j = submit()
    age(pb, j, 301)
    assert state(j)["status"] == "failed" and state(j)["error"].startswith("Not printed")
    assert c.post(f"{B}/jobs/{j}/acknowledge", headers=auth).status_code == 409


def test_job_behind_a_long_print_does_not_expire(env):
    pb, c, auth, _, submit, state = env
    first, second = submit(), submit()
    c.post(f"{B}/jobs/{first}/acknowledge", headers=auth)
    age(pb, second, 600)
    assert state(second)["status"] == "queued"


def test_silent_tablet_gives_unknown_not_failed_and_can_resolve_later(env):
    pb, c, auth, reg, submit, state = env
    j = submit()
    c.post(f"{B}/jobs/{j}/acknowledge", headers=auth)
    age(pb, j, 200)
    pb._devices[reg["deviceId"]]["last_seen"] -= 200
    assert state(j)["status"] == "unknown"
    c.post(f"{B}/jobs/{j}/complete", headers=auth)
    assert state(j)["status"] == "completed"
    c.post(f"{B}/jobs/{j}/failed", headers=auth, json={"error": "late"})
    assert state(j)["status"] == "completed"


def test_cancelled_job_is_never_offered(env):
    _, c, auth, _, submit, _ = env
    j = submit()
    assert c.post(f"{B}/public/jobs/{j}/cancel").status_code == 200
    assert c.get(B + "/jobs", headers=auth).get_json()["jobs"] == []


def test_tampered_or_revoked_token_is_rejected(env, monkeypatch):
    _, c, auth, _, _, _ = env
    assert c.get(B + "/jobs", headers={"Authorization": auth["Authorization"] + "0"}).status_code == 401
    monkeypatch.setenv("VPRINT_BRIDGE_REGISTRATION_KEY", "rotated")
    assert c.get(B + "/jobs", headers=auth).status_code == 401

def test_submit_web_accepts_sandboxed_srcdoc_with_same_host_referer(env):
    _, c, _, reg, _, _ = env
    response = c.post(
        B + "/submit-web",
        headers={"Origin": "null", "Referer": "http://localhost/",
                 "Sec-Fetch-Site": "same-origin"},
        data={"deviceId": reg["deviceId"],
              "file": (io.BytesIO(b"%PDF-1.4"), "a.pdf")},
    )
    assert response.status_code == 200
    assert response.get_json()["job"]["id"]


def test_submit_web_rejects_cross_origin_srcdoc_referer(env):
    _, c, _, reg, _, _ = env
    response = c.post(
        B + "/submit-web",
        headers={"Origin": "null", "Referer": "https://attacker.example/"},
        data={"deviceId": reg["deviceId"],
              "file": (io.BytesIO(b"%PDF-1.4"), "a.pdf")},
    )
    assert response.status_code == 403


def test_submit_web_accepts_matching_explicit_origin(env):
    _, c, _, reg, _, _ = env
    response = c.post(
        B + "/submit-web",
        headers={"Origin": "http://localhost", "Sec-Fetch-Site": "same-origin"},
        data={"deviceId": reg["deviceId"],
              "file": (io.BytesIO(b"%PDF-1.4"), "a.pdf")},
    )
    assert response.status_code == 200



def test_submit_web_accepts_opaque_srcdoc_with_same_origin_fetch_metadata(env):
    _, c, _, reg, _, _ = env
    response = c.post(
        B + "/submit-web",
        headers={"Origin": "null", "Referer": "about:srcdoc",
                 "Sec-Fetch-Site": "same-origin"},
        data={"deviceId": reg["deviceId"],
              "file": (io.BytesIO(b"%PDF-1.4"), "a.pdf")},
    )
    assert response.status_code == 200
    assert response.get_json()["job"]["id"]


def test_submit_web_rejects_opaque_origin_without_same_origin_metadata(env):
    _, c, _, reg, _, _ = env
    response = c.post(
        B + "/submit-web",
        headers={"Origin": "null", "Referer": "about:srcdoc",
                 "Sec-Fetch-Site": "cross-site"},
        data={"deviceId": reg["deviceId"],
              "file": (io.BytesIO(b"%PDF-1.4"), "a.pdf")},
    )
    assert response.status_code == 403
