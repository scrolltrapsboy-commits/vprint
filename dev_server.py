from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import URLError


class NoCacheHandler(SimpleHTTPRequestHandler):
    """Static file handler that always disables browser/proxy caching."""

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


def _wait_for_health(url: str, timeout: int = 8, interval: float = 0.5) -> bool:
    """Poll the given health URL until it responds 200 or we time out."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            req = Request(url)
            with urlopen(req, timeout=2) as resp:
                if resp.status == 200:
                    return True
        except (URLError, OSError):
            pass
        time.sleep(interval)
    return False


def _start_converter_server(serve_dir: Path) -> subprocess.Popen | None:
    """Start the PPT converter server as a background subprocess."""
    converter_script = serve_dir / "ppt_converter_server.py"
    if not converter_script.exists():
        print("[WARN] ppt_converter_server.py not found -- PPT conversion unavailable")
        return None

    try:
        proc = subprocess.Popen(
            [sys.executable, str(converter_script), "--port", "5000", "--timeout", "600"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            cwd=str(serve_dir),
        )

        # Wait for the server to start responding to health checks
        health_url = "http://127.0.0.1:5000/health"
        if _wait_for_health(health_url, timeout=8):
            print("[OK] PPT converter server ready on http://127.0.0.1:5000")
            return proc
        else:
            # Server started but never became healthy - check if it crashed
            if proc.poll() is not None:
                out = ""
                try:
                    out, _ = proc.communicate(timeout=2)
                except Exception:
                    pass
                print(f"[ERROR] PPT converter server failed to start:")
                for line in out.strip().splitlines() if out else ["(no output)"]:
                    print(f"  {line}")
            else:
                print("[WARN] PPT converter server started but health check timed out")
                print("       It may still be loading. Check http://127.0.0.1:5000/health")
            return proc  # Return proc anyway -- it might come alive later
    except FileNotFoundError:
        print("[WARN] Python not available -- PPT conversion unavailable")
        return None
    except Exception as ex:
        print(f"[WARN] Could not start PPT converter: {ex}")
        return None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run V PRINT dev server with auto-started PPT converter."
    )
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Port to bind (default: 8000)")
    parser.add_argument(
        "--directory",
        default=".",
        help="Directory to serve (default: current directory)",
    )
    parser.add_argument(
        "--no-converter",
        action="store_true",
        help="Skip auto-starting the PPT converter server",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    serve_dir = Path(args.directory).resolve()
    if not serve_dir.exists() or not serve_dir.is_dir():
        raise SystemExit(f"Directory not found: {serve_dir}")

    os.chdir(serve_dir)

    # Start the PPT converter server in background
    converter_proc = None
    if not args.no_converter:
        converter_proc = _start_converter_server(serve_dir)

    # Start the static file server
    server = ThreadingHTTPServer((args.host, args.port), NoCacheHandler)

    print(f"[OK] Serving {serve_dir} on http://{args.host}:{args.port} (no-cache)")
    if converter_proc:
        if converter_proc.poll() is None:
            print("[OK] PPT converter running on http://127.0.0.1:5000")
            print("[OK] Upload a PPT/PPTX file to convert slides to 4K images")
        else:
            print("[INFO] PPT converter exited - start manually for PPT support")
    else:
        print("[INFO] PPT conversion unavailable (start ppt_converter_server.py manually)")
    print("")
    print("Press Ctrl+C to stop all servers")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
    finally:
        server.server_close()
        if converter_proc and converter_proc.poll() is None:
            print("Stopping PPT converter...")
            converter_proc.terminate()
            try:
                converter_proc.wait(timeout=3)
            except Exception:
                converter_proc.kill()


if __name__ == "__main__":
    main()
