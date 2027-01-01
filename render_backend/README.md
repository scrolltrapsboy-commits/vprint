# V PRINT combined website, conversion API and tablet print bridge

The Render service runs the website and Python API behind one same-origin Node gateway. The website is served from the repository root; API requests are proxied to the Flask worker.

## Render deployment

1. Connect `scrolltrapsboy-commits/vprint` to Render as a Blueprint. Render reads the root `render.yaml`.
2. Set `VPRINT_BRIDGE_REGISTRATION_KEY` to a long random secret. Keep it private; enter the same value in V PRINT CONNECT and when the website asks to submit a print job.
3. Set `VPRINT_BRIDGE_ADMIN_KEY` to a separate long random secret if the operator endpoints are used.
4. Deploy the Docker service. The Dockerfile installs LibreOffice and the Python dependencies, then starts the Node gateway and one Gunicorn worker.
5. Verify `https://YOUR-SERVICE.onrender.com/health` returns HTTP 200 with `ok: true` and `libreoffice: true`.
6. Verify `https://YOUR-SERVICE.onrender.com/api/print-bridge/health` reports `protocol: 2` and `registration_configured: true`.
7. Install/configure a compatible V PRINT CONNECT tablet app, register it with the same registration key, set the Brother printer IP and IPP port 631, run its printer test, and start the bridge.
8. Open the website on the same Render service, upload a supported document, wait for previews to finish, and press **Send to Printer**. The page creates a PDF, submits it to the same-origin print bridge, and polls the job state returned by the tablet.

## Print flow

- Browser: `GET /api/print-bridge/available-devices`
- Browser: `POST /api/print-bridge/submit` with multipart `file`, `deviceId`, `copies`, `paper`, and `orientation`; header `X-Registration-Key`.
- Tablet: registers with `POST /api/print-bridge/register`, then sends authenticated heartbeats, polls `GET /api/print-bridge/jobs`, downloads and acknowledges jobs, and reports completion/failure.
- Browser: polls `GET /api/print-bridge/public/jobs/{job_id}`.

Requests are same-origin. This avoids the opaque-origin/CORS failure that can happen when a page is submitted from an embedded `about:srcdoc` iframe. The main website is now a standalone root `index.html`, not a base64-wrapped iframe page.

## API

- `GET /health` — combined service and LibreOffice health check
- `GET /api/print-bridge/health` — print bridge status
- `POST /convert` — multipart PowerPoint conversion, field `file`
- `GET /status/{job_id}` — conversion status
- `GET /slides/{job_id}/{filename}` — rendered slide PNG
- `POST /cancel/{job_id}` — cancel conversion
- `GET /list` — recent conversion jobs

## Runtime constraints and safety

- Keep exactly one Render instance and one Gunicorn worker: print queue/device state is held in process memory.
- Jobs and generated files use the container temporary filesystem. A restart/redeploy can lose queued jobs and previews. Do not submit the same job again until the printer is checked if a job's final state is unknown.
- The print bridge accepts PDF jobs up to 50 MB. It validates the PDF signature, device availability, copies (1–50), paper and orientation.
- A successful browser submission means the server queued the job; only the tablet's final report can mark it completed. A completed state means the tablet/printer stack reported completion; it is not a physical paper sensor.
- The bridge does not expose printer credentials to the browser. The registration key is submitted only to the same-origin backend over HTTPS.
- Configure access controls and rate limits before public production use. The registration key is a shared secret; do not publish it in source control.
