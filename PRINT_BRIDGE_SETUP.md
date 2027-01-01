# V PRINT CONNECT 0.4: setup and repair notes

## Why jobs failed (0.2)
1. The app defaulted to RAW TCP 9100. It sent PWG raster, never read a reply, and then
   always reported FAILED, whether or not anything printed.
2. A report for a job the server had forgotten (any restart) returned 404 and stopped the
   app fetching new jobs until its data was cleared.
3. A restart also unregistered the tablet.
4. Heartbeats stopped while printing, so a busy tablet looked offline.
5. Queued jobs never expired, and website Cancel did not cancel them on the server.

Website code in this repository also could not print: no handler read the chosen file,
`sheetBitmapCache` was never declared, and `pick()` / `chg()` (settings) did not exist.

## Install (do these in order)
1. Deploy this code to Render. Keep `VPRINT_BRIDGE_REGISTRATION_KEY` set, one worker.
   The 0.2 app stops working against the new server (its token is rejected).
2. Open `<backend>/api/print-bridge/health`; it should show `"protocol": 2`.
3. If the tablet has V PRINT CONNECT 0.2, uninstall it first (different signing key). 0.3 updates in place.
4. Install `vprint-connect-v0.4.apk` (allow "install unknown apps" when asked).
5. Enter the backend URL, registration key, printer IP, port **631**.
6. Tap **Save and register**, then **Test printer**. Expect `Ready: PWG raster ...`
   or `Ready: Apple raster ...`. Anything else is the exact reason it cannot print.
7. Tap **Start bridge**, then **Allow unrestricted battery**. On Xiaomi, Oppo, Vivo and
   similar, also enable Autostart for the app.
8. Give the printer a reserved (fixed) IP address in the router.
9. On the website, press Ctrl+Shift+R, upload a one-page PDF and print it.

## What the website statuses mean
| Status | Meaning |
|---|---|
| Completed | The printer reported the job finished. |
| Failed | It did not print, or the printer aborted it. The message says which. |
| Check the printer | Outcome not confirmed. Look at the paper before printing again. |
| Waiting | Not sent yet. Expires after 5 minutes if the tablet or printer stays unavailable. |

## Limits
- One-sided only. PDF, JPG, PNG, WEBP, TXT, and PPT/PPTX (via the converter). Export Word to PDF.
- Jobs are held in memory: a server restart loses queued jobs (the website says so).

## Building and testing
    cd android
    ANDROID_JAR=.../android-34/android.jar KEYSTORE=... KEYPASS=... ./build.sh
    pytest ../render_backend/tests
The signing key is not in the repository. Keep it safe: updates must use the same key.

## New in 0.4

- Enter the registration key once. It is stored encrypted and the tablet registers again by itself.
- Long polling (the server now runs 16 threads) and a 30 s heartbeat replace the 5 s and 10 s loops.
- Wi-Fi high-performance lock only while printing; connections are reused.
- Starts by itself after setup; reconnects when the network returns; searches for the printer if its IP changes.
- Amber after 45 s without contact, red after 90 s or when the key is rejected.
