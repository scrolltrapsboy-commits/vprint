"""End to end: server.js + Flask + the app's core classes + CUPS ippeveprinter.
Usage: python e2e.py <workdir> <classpath> [LD_PRELOAD]"""
import ctypes, glob, io, os, shutil, signal, subprocess, sys, time, requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
W = os.path.abspath(sys.argv[1]); CP = sys.argv[2]; PRELOAD = sys.argv[3] if len(sys.argv) > 3 else ""
shutil.rmtree(W, ignore_errors=True); os.makedirs(W + "/spool")
KEY = "test-key"; BASE = "http://127.0.0.1:10055"; API = BASE + "/api/print-bridge"
procs = []; results = []
env = dict(os.environ, PORT="10055", WORKER_PORT="5055", VPRINT_BRIDGE_REGISTRATION_KEY=KEY, BRIDGE_FILES_DIR=W + "/files")
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS"): env.pop(k, None)

def start(args, log, extra=None):
    p = subprocess.Popen(args, stdout=open(f"{W}/{log}", "a"), stderr=subprocess.STDOUT,
                         env=dict(env, **(extra or {})), start_new_session=True, cwd=ROOT)
    procs.append(p); return p
def stop(p):
    try: os.killpg(p.pid, signal.SIGKILL)
    except ProcessLookupError: pass
    p.wait()
def wait(fn, t=60):
    end = time.time() + t
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except requests.RequestException: pass
        time.sleep(0.3)
    return None
def server():
    p = start(["node", "server.js"], "server.log")
    assert wait(lambda: requests.get(API + "/health", timeout=2).ok); return p
def mode(m): open(W + "/mode", "w").write(m)
def printer(formats, colour=True):
    return start(["ippeveprinter", "-p", "8641", "-s", "10,5" if colour else "10", "-f", formats, "-d", W + "/spool", "-k", "-c", W + "/cmd.sh", "Sim"],
                 "printer.log", {"LD_PRELOAD": PRELOAD} if PRELOAD else None)
def harness(): return start(["java", "-cp", CP, "com.vprint.core.Harness", BASE, KEY, "8641", W + "/tablet"], "tablet.log")
def device():
    d = requests.get(API + "/available-devices").json()["devices"]
    return d[0] if d and d[0]["printer"].get("online") else None
def submit(body=b"%PDF-1.4 test", copies=1):
    return requests.post(API + "/submit", headers={"X-Registration-Key": KEY},
                         data={"deviceId": wait(device)["deviceId"], "copies": copies}, files={"file": ("a.pdf", body)})
def status(j):
    r = requests.get(API + "/public/jobs/" + j); return r.json().get("job", {"status": str(r.status_code)})
def final(j, t=60):
    wait(lambda: status(j)["status"] not in ("queued", "printing"), t); return status(j)
def check(name, ok, detail=""):
    results.append(ok); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)
def printed(): return len(glob.glob(W + "/spool/*.pwg") + glob.glob(W + "/spool/*.urf"))

class Hdr(ctypes.Structure):
    _fields_ = [("text", ctypes.c_char * 256), ("u", ctypes.c_uint * 41)]
bpls = []
def decode(path):
    """Decode with libcups (the reference reader) and compare every pixel with what was rendered."""
    lib = ctypes.CDLL("libcups.so.2"); lib.cupsRasterOpen.restype = ctypes.c_void_p
    for f in ("cupsRasterReadHeader2", "cupsRasterReadPixels", "cupsRasterClose"):
        getattr(lib, f).argtypes = [ctypes.c_void_p] + ([] if f.endswith("Close") else [ctypes.c_void_p] + ([ctypes.c_uint] if f.endswith("Pixels") else []))
    fd = os.open(path, os.O_RDONLY); r = lib.cupsRasterOpen(fd, 0)
    pages = []; del bpls[:]
    while True:
        raw = ctypes.create_string_buffer(1796)
        if not lib.cupsRasterReadHeader2(r, raw): break
        u = lambda off: int.from_bytes(raw.raw[off:off + 4], sys.byteorder)
        w, h, bpl = u(372), u(376), u(392); bpls.append(bpl); row = ctypes.create_string_buffer(bpl); good = True
        for y in range(h):
            if lib.cupsRasterReadPixels(r, row, bpl) != bpl: good = False; break
            if y in (0, h // 8, h // 2 + 1, h // 2 + 30, h - 1):
                want = bytearray()
                for x in range(w):
                    page = len(pages) % 2; v = 0xFFFFFF
                    # above 300 dpi the app renders at 300 and doubles pixels
                    k = 2 if u(276) == 600 else 1; sw, sh = round(21000 * u(276) / k / 2540), round(29700 * u(276) / k / 2540)
                    sx, sy = min(x // k, sw - 1), min(y // k, sh - 1)
                    if sh // 10 < sy < sh // 5: v = 0xCC0000 if page == 0 else 0x0000CC
                    elif sh // 2 < sy < sh // 2 + 64 and 100 < sx < 700: v = ((sx * 7919 + sy * 104729) % 0x1000000) & (0xFFFFFF if sx // 50 % 2 == 0 else 0xC0C0C0)
                    if bpl == w: want.append(((v >> 16) * 77 + ((v >> 8) & 255) * 150 + (v & 255) * 29) >> 8)
                    else: want += v.to_bytes(3, "big")
                if row.raw != bytes(want):
                    good = False
        pages.append((w, h, u(276), good))
    lib.cupsRasterClose(r); os.close(fd); return pages

open(W + "/cmd.sh", "w").write(f"""#!/bin/sh
case "$(cat {W}/mode)" in fail) exit 1;; slow) sleep 8;; esac
exit 0
""")
os.chmod(W + "/cmd.sh", 0o755); mode("ok")
try:
    for fmt, ext, colour in (("image/pwg-raster", "pwg", True), ("image/urf", "urf", True), ("image/pwg-raster", "pwg", False), ("image/urf", "urf", False)):
        label = ext + (" colour" if colour else " greyscale")
        s = server(); p = printer(fmt, colour); t = harness()
        j = submit(copies=2).json()["job"]["id"]; r = final(j)
        check(f"{label}: website job reaches the printer and ends completed", r["status"] == "completed", r)
        files = glob.glob(W + "/spool/*." + ext)
        d = decode(files[0]) if files else []
        check(f"{label}: libcups decodes 2 pages x 2 copies with identical pixels", len(d) == 4 and all(x[3] for x in d) and bpls[-1] == d[0][0] * (3 if colour else 1), d)
        for x in (s, p, t): stop(x)
        shutil.rmtree(W + "/spool"); os.makedirs(W + "/spool"); shutil.rmtree(W + "/tablet")

    s = server(); p = printer("image/pwg-raster"); t = harness(); wait(device)
    mode("fail"); j = submit().json()["job"]["id"]; r = final(j)
    check("printer aborts -> failed, with the printer's reason", r["status"] == "failed" and "abort" in r["error"], r)
    mode("slow"); j = submit().json()["job"]["id"]
    wait(lambda: status(j)["status"] == "printing")
    c = requests.post(API + f"/public/jobs/{j}/cancel")
    check("cancel after the tablet claimed the job is refused honestly", c.status_code == 409, c.json().get("error"))
    r = final(j); check("slow print still completes", r["status"] == "completed", r)
    r = submit(b"<html>not a pdf")
    check("corrupt upload rejected at submission", r.status_code == 415, r.json())
    mode("ok"); j = submit(b"%PDF-1.4 CORRUPT").json()["job"]["id"]; r = final(j)
    check("unrenderable document -> failed, says nothing printed", r["status"] == "failed" and r["error"].startswith("Not printed"), r)

    # server restart: the same tablet must carry on without re-registering
    stop(s); s = server(); j = submit().json()["job"]["id"]; r = final(j)
    check("after server restart the tablet keeps working", r["status"] == "completed", r)

    # server restarts while a job is printing: its report gets 404 and must not wedge the queue
    mode("slow"); j = submit().json()["job"]["id"]; wait(lambda: status(j)["status"] == "printing"); time.sleep(1)
    stop(s); time.sleep(1); s = server()
    wait(lambda: "report dropped" in open(W + "/tablet.log").read(), 40); mode("ok")
    j2 = submit().json()["job"]["id"]; r = final(j2)
    check("lost job's report is dropped and the next job prints", r["status"] == "completed", r)

    # tablet app killed mid-print, then restarted: resumes monitoring, never re-sends
    before = printed(); mode("slow"); j = submit().json()["job"]["id"]
    wait(lambda: printed() > before); time.sleep(1.5); stop(t); t = harness(); r = final(j)
    check("app restart mid-print -> real result, no second copy", r["status"] == "completed" and printed() == before + 1, (r["status"], printed() - before))

    # the server stops accepting the token (key rotated, or an older server restarted)
    stop(t); store = open(W + "/tablet/store").read()
    open(W + "/tablet/store", "w").write("\n".join("token=stale.bad.token" if l.startswith("token=") else l for l in store.split("\n")))
    before = open(W + "/tablet.log").read().count("REGISTERED"); t = harness()
    ok = wait(lambda: open(W + "/tablet.log").read().count("REGISTERED") > before, 30)
    j = submit().json()["job"]["id"]; r = final(j)
    check("rejected token -> tablet registers again by itself and prints", bool(ok) and r["status"] == "completed", r["status"])

    # idle tablet: long polling, so very few requests, yet a job starts at once
    time.sleep(2); n = open(W + "/tablet.log").read().count("POLL"); time.sleep(30)
    n = open(W + "/tablet.log").read().count("POLL") - n
    check("idle for 30 s -> at most 2 job polls", n <= 2, n)
    began = time.time(); j = submit().json()["job"]["id"]
    wait(lambda: status(j)["status"] != "queued", 20); delay = time.time() - began
    check("waiting tablet picks up a new job within 5 s", delay < 5, round(delay, 1)); final(j)

    stop(p)
    wait(lambda: "Cannot connect" in requests.get(API + "/available-devices").json()["devices"][0]["printer"]["detail"], 20)
    d = requests.get(API + "/available-devices").json()["devices"][0]
    r = requests.post(API + "/submit", headers={"X-Registration-Key": KEY}, data={"deviceId": d["deviceId"]}, files={"file": ("a.pdf", b"%PDF-1.4")})
    check("printer off -> submission refused with the real reason", r.status_code == 409 and "Cannot connect" in r.json()["error"], r.json())
    stop(t); stop(s)
finally:
    for q in procs: stop(q)
print(f"{sum(results)}/{len(results)} passed"); sys.exit(0 if all(results) else 1)
