# V PRINT tablet print bridge

The Flask service exposes the tablet bridge under `/api/print-bridge`.

## Required Render environment variables

Set both values in the Render service Environment tab (never commit the values):
- `VPRINT_BRIDGE_REGISTRATION_KEY`: one-time key entered in V PRINT CONNECT to register a tablet.
- `VPRINT_BRIDGE_ADMIN_KEY`: secret used by the V PRINT server/operator to create print jobs and list registered devices.

The Render Blueprint declares both with `sync: false`, so Render prompts for them when applying the Blueprint. Existing services may need the values added manually.

## Endpoints

Tablet:
- `POST /register` — bearer registration key; returns `deviceId` and `deviceToken`.
- `POST /heartbeat` — bearer device token and printer status.
- `POST /printer-status` — bearer device token and printer status.
- `GET /jobs` — returns queued jobs assigned to that tablet.
- `GET /jobs/{id}/download` — downloads a queued job file.
- `POST /jobs/{id}/acknowledge` — marks a job printing.
- `POST /jobs/{id}/complete` — marks a job completed.
- `POST /jobs/{id}/failed` — marks a job failed.

Operator:
- `GET /admin/devices` — `X-Admin-Key: <VPRINT_BRIDGE_ADMIN_KEY>`; returns device IDs and last-seen/printer state (never tokens).
- `POST /admin/jobs` — same header, multipart fields `file`, `deviceId`, optional `copies`, `paper` (A4/LETTER/4X6), and `orientation` (portrait/landscape).

Example create-job request:
```powershell
curl.exe -X POST "https://YOUR-SERVICE.onrender.com/api/print-bridge/admin/jobs" `
  -H "X-Admin-Key: YOUR_ADMIN_KEY" `
  -F "deviceId=DEVICE_ID_FROM_ADMIN_DEVICES" `
  -F "copies=1" -F "paper=A4" -F "orientation=portrait" `
  -F "file=@C:\\path\\to\\sample.pdf"
```

## Current limitations

This is an initial integration/test bridge. Device/job metadata and uploaded files are held in process memory and `/tmp`. They are lost when the Render instance restarts or redeploys. For production, move device/job state to a managed database and files to durable object storage (or add a persistent Render disk on a supported paid service). The current admin job endpoint is a test/operator interface; the public V PRINT website has not yet been wired to create jobs automatically.

The Android app uses IPP at `http://PRINTER_IP:631/ipp/print` and requires the printer to accept IPP/PWG Raster. A TCP port 9100 test alone does not prove IPP on port 631 works; use the app's **Test printer (IPP)** action to verify.
