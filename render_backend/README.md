# V PRINT Render Backend

This service provides the PowerPoint conversion API used by V PRINT. It converts PPT/PPTX uploads to PNG slide previews using LibreOffice and PyMuPDF.

## Deploy on Render

1. Push this repository to GitHub.
2. In Render, choose **New + → Blueprint** and connect `scrolltrapsboy-commits/vprint`.
3. Render reads the root `render.yaml` and creates the Docker web service named `vprint-backend`.
4. Wait for the first build and deploy to finish.
5. Open `https://YOUR-SERVICE.onrender.com/health`. It should return JSON with `"ok": true` and `"libreoffice": true`.
6. Save the service URL. The HTML/JavaScript still needs a later change to replace its local `127.0.0.1:5000` converter URL with this Render URL. Do not edit the frontend URL until the service health check succeeds.

## API

- `GET /` — service information
- `GET /health` — health check
- `POST /convert` — multipart upload, field name `file`; returns `job_id`
- `GET /status/{job_id}` — conversion status and slide URLs
- `GET /slides/{job_id}/{filename}` — PNG slide image
- `POST /cancel/{job_id}` — request cancellation
- `GET /list` — active and recent jobs

## Environment variables

- `CORS_ORIGINS`: comma-separated allowed website origins. Set this to the exact V PRINT website origin(s) after the frontend URL is known. `*` is only a temporary setup value.
- `MAX_UPLOAD_MB`: maximum upload size (default 150).
- `MAX_SLIDES`: maximum slides per presentation (default 100).
- `RENDER_DPI`: image render quality (default 192 DPI).
- `MAX_CONCURRENT_JOBS`: conversion concurrency (default 2).
- `JOB_TTL_SECONDS`: completed/error job retention (default 900 seconds).

## Important limitations of this first deployment

The job queue and generated files are held in process memory and the container's temporary filesystem. They are not durable: a restart, redeploy, or scaling to multiple instances can interrupt jobs and remove previews. Keep one instance for this initial integration. Before production use with important documents or multiple users, move job metadata to Redis/PostgreSQL and generated slide files to persistent object storage. Also configure CORS to the exact frontend domain and add user authentication/quotas before exposing this endpoint to unrestricted public traffic.

This backend does not process payments or send print jobs to the Brother printer. Those require separate integrations and will be addressed without pretending that browser print is direct network printing.
