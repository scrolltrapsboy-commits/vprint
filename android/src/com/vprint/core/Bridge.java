package com.vprint.core;

import java.io.File;
import java.io.IOException;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Job handling. Two rules: never send a job to the printer twice, and never
 * claim an outcome the printer did not confirm.
 */
public final class Bridge {
    public interface Store {
        String get(String key);               // "" when missing
        void put(String key, String value);   // must be durable before returning
        void remove(String key);
        Set<String> keys();
    }

    public interface Listener {
        void log(String message);
        void current(String jobId);           // "" when idle
    }

    public interface Running {
        boolean running();
    }

    private static final String KEY = "job:";

    private final Api api;
    private final Ipp ipp;
    private final Store store;
    private final Raster.Renderer renderer;
    private final File dir;
    private final Listener listener;
    private final Running run;
    private final Map<String, Integer> downloadFailures = new HashMap<String, Integer>();
    long pollMillis = 3000;
    /** Set by poll() when the caller should pause before polling again. */
    private boolean backOff;
    public boolean backOff() { return backOff; }
    long printTimeoutMillis = 15 * 60 * 1000;

    public Bridge(Api api, Ipp ipp, Store store, Raster.Renderer renderer, File dir, Listener listener, Running run) {
        this.api = api; this.ipp = ipp; this.store = store; this.renderer = renderer;
        this.dir = dir; this.listener = listener; this.run = run;
    }

    /** One polling cycle. Returns a status line for the screen. */
    public String poll() throws IOException, InterruptedException {
        backOff = false;
        long asked = 0;
        resume();
        flush();
        try {
            asked = System.currentTimeMillis();
            JSONArray jobs = api.get("/jobs?wait=25").getJSONArray("jobs");
            for (int i = 0; i < jobs.length(); i++) {
                JSONObject job = jobs.getJSONObject(i);
                if (record(job.getString("id")) != null) continue; // already handled
                // Check before downloading: a queued job waits while the printer is off.
                Printer printer = Printer.check(ipp);
                if (!printer.ready) {
                    backOff = true;
                    return "Printer unavailable: " + printer.detail;
                }
                String result = process(job);
                backOff = record(job.getString("id")) == null; // still queued: do not spin
                flush();
                return result;
            }
        } catch (JSONException e) {
            throw new IOException("Unexpected reply from the server: " + e.getMessage());
        }
        // An older server answers at once instead of holding the request.
        backOff = System.currentTimeMillis() - asked < 5000;
        return "Connected";
    }

    private JSONObject record(String id) {
        String text = store.get(KEY + id);
        if (text.length() == 0) return null;
        try {
            return new JSONObject(text);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private void save(String id, String state, String outcome, String error, int printerJob) {
        try {
            store.put(KEY + id, new JSONObject().put("state", state).put("outcome", outcome)
                    .put("error", error).put("printerJob", printerJob).put("at", System.currentTimeMillis()).toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Record a final outcome; flush() delivers it to the server. */
    private String settle(String id, String outcome, String error) {
        save(id, "report", outcome, error, 0);
        listener.log("Job " + shortId(id) + ": " + outcome + (error.length() == 0 ? "" : " - " + error));
        return error.length() == 0 ? "Printed " + shortId(id) : error;
    }

    private static String shortId(String id) {
        return id.length() > 8 ? id.substring(0, 8) : id;
    }

    /** Deliver outcomes. A report that fails never blocks other reports or new jobs. */
    private void flush() {
        List<String> done = new ArrayList<String>();
        for (String key : new ArrayList<String>(store.keys())) {
            if (!key.startsWith(KEY)) continue;
            String id = key.substring(KEY.length());
            JSONObject r = record(id);
            if (r == null) continue;
            if (r.optString("state").equals("done")) done.add(key);
            if (!r.optString("state").equals("report")) continue;
            String outcome = r.optString("outcome");
            try {
                JSONObject body = new JSONObject();
                if (!outcome.equals("completed")) body.put("error", r.optString("error"));
                api.post("/jobs/" + id + '/' + (outcome.equals("completed") ? "complete" : outcome), body);
                save(id, "done", outcome, "", 0);
            } catch (Api.HttpError e) {
                if (e.code == 404 || e.code == 409) {
                    save(id, "done", outcome, "", 0);
                    listener.log("Server no longer has job " + shortId(id) + "; report dropped");
                } else {
                    listener.log("Could not report job " + shortId(id) + ", will retry: " + e.getMessage());
                }
            } catch (IOException e) {
                listener.log("Could not report job " + shortId(id) + ", will retry: " + e.getMessage());
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
        }
        if (done.size() > 200) for (String key : done.subList(0, 100)) store.remove(key);
    }

    /** Finish anything interrupted by the app or tablet stopping. Never re-sends. */
    private void resume() throws InterruptedException {
        for (String key : new ArrayList<String>(store.keys())) {
            if (!key.startsWith(KEY)) continue;
            String id = key.substring(KEY.length());
            JSONObject r = record(id);
            if (r == null) continue;
            if (r.optString("state").equals("sending")) {
                settle(id, "unknown", "The app stopped while sending to the printer. Check the printer before printing again.");
            } else if (r.optString("state").equals("monitoring") && run.running()) {
                listener.current(id);
                try {
                    monitor(id, r.optInt("printerJob"));
                } finally {
                    listener.current("");
                }
            }
        }
    }

    private void progress(String id, String message) {
        try {
            api.post("/jobs/" + id + "/progress", new JSONObject().put("message", message));
        } catch (IOException e) {
            listener.log("Progress not delivered: " + e.getMessage());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private String process(JSONObject job) throws JSONException, InterruptedException {
        String id = job.getString("id");
        if (!id.matches("[A-Za-z0-9-]{1,64}")) return "Ignored a job with an invalid id";
        File document = new File(dir, "job.document"), raster = new File(dir, "job.raster");
        listener.current(id);
        try {
            progress(id, "Tablet is downloading the document…");
            try {
                api.download(id, document, job.optLong("size"), job.optString("sha256"));
            } catch (IOException e) {
                Integer before = downloadFailures.get(id);
                int tries = before == null ? 1 : before + 1;
                downloadFailures.put(id, tries);
                if (tries < 3) return "Download failed, will retry: " + e.getMessage();
                return settle(id, "failed", "Not printed: download failed: " + e.getMessage());
            }
            Printer printer = Printer.check(ipp);
            if (!printer.ready) return "Printer unavailable: " + printer.detail;
            Raster.Paper paper;
            try {
                progress(id, "Tablet is preparing the pages…");
                paper = Raster.paper(job.optString("paper", "A4"));
                int copies = job.optInt("copies", 1);
                if (copies < 1 || copies > 50) throw new IllegalArgumentException("Copies must be 1-50");
                Raster.Pages pages = renderer.open(document);
                try {
                    Raster.write(pages, raster, printer, paper, copies);
                } finally {
                    pages.close();
                }
            } catch (Throwable e) { // includes OutOfMemoryError
                return settle(id, "failed", "Not printed: the document could not be prepared: " + e.getMessage());
            }

            // Claim the job. Without a yes from the server it may be cancelled or expired.
            IOException claimError = null;
            for (int attempt = 0; attempt < 3; attempt++) {
                try {
                    api.post("/jobs/" + id + "/acknowledge", new JSONObject());
                    claimError = null;
                    break;
                } catch (Api.HttpError e) {
                    if (e.code == 404 || e.code == 409) {
                        save(id, "done", "cancelled", "", 0);
                        listener.log("Job " + shortId(id) + " was cancelled or expired; not printed");
                        return "Skipped a cancelled job";
                    }
                    claimError = e;
                } catch (IOException e) {
                    claimError = e;
                }
                Thread.sleep(pollMillis);
            }
            if (claimError != null) return settle(id, "failed", "Not printed: could not confirm the job with the server.");

            String name = "vprint-" + shortId(id);
            save(id, "sending", "", "", 0);
            Ipp.Reply reply;
            try {
                reply = ipp.printJob(raster, printer.format, name, paper.media, printer.color);
                for (int busy = 0; reply.status == Ipp.BUSY && busy < 20; busy++) {
                    progress(id, "Printer is busy; waiting…");
                    Thread.sleep(pollMillis);
                    reply = ipp.printJob(raster, printer.format, name, paper.media, printer.color);
                }
            } catch (Ipp.NotSent e) {
                return settle(id, "failed", "Not printed: " + e.getMessage());
            } catch (IOException e) {
                return settle(id, "unknown", "Connection to the printer broke while sending (" + e.getMessage()
                        + "). Check the printer before printing again.");
            }
            if (!reply.ok()) {
                String why = reply.text("status-message");
                return settle(id, "failed", "Not printed: the printer rejected the job (IPP 0x"
                        + Integer.toHexString(reply.status) + (why.length() == 0 ? "" : ", " + why) + ").");
            }
            int printerJob = reply.number("job-id", -1);
            if (printerJob < 0) return settle(id, "unknown", "The printer accepted the data but gave no job number. Check the printer.");
            save(id, "monitoring", "", "", printerJob);
            return monitor(id, printerJob);
        } finally {
            document.delete();
            raster.delete();
            listener.current("");
        }
    }

    private String monitor(String id, int printerJob) throws InterruptedException {
        long end = System.currentTimeMillis() + printTimeoutMillis, lastSent = 0;
        String last = "no status from the printer", sent = "";
        int errors = 0;
        while (System.currentTimeMillis() < end) {
            if (!run.running()) return "Stopped; will check the job when restarted";
            String note;
            try {
                Ipp.Reply r = ipp.jobAttributes(printerJob);
                String jobName = r.text("job-name");
                if (r.status == Ipp.NOT_FOUND || (jobName.length() > 0 && !jobName.equals("vprint-" + shortId(id))))
                    return settle(id, "unknown", "The printer no longer remembers this job. Check the printer before printing again.");
                if (!r.ok()) {
                    if (++errors >= 10) return settle(id, "unknown", "The printer will not report this job (IPP 0x"
                            + Integer.toHexString(r.status) + "). Check the printer.");
                    Thread.sleep(pollMillis);
                    continue;
                }
                int state = r.number("job-state", 0);
                List<String> why = r.strings("job-state-reasons");
                if (state == 9) {
                    if (why.toString().contains("error"))
                        return settle(id, "unknown", "The printer finished the job with errors (" + Printer.describe(why) + "). Check the paper.");
                    return settle(id, "completed", "");
                }
                if (state == 7 || state == 8)
                    return settle(id, "failed", "The printer " + (state == 7 ? "cancelled" : "aborted") + " the job ("
                            + Printer.describe(why) + "). Some pages may have printed.");
                Printer p = Printer.check(ipp);
                note = p.ready ? "Printer is printing…" : p.detail;
            } catch (IOException e) {
                note = "Lost connection to the printer; still checking…";
            }
            last = note;
            if (!note.equals(sent) || System.currentTimeMillis() - lastSent > 60000) {
                progress(id, note);
                sent = note;
                lastSent = System.currentTimeMillis();
            }
            Thread.sleep(pollMillis);
        }
        return settle(id, "unknown", "The printer did not confirm completion in time (last: " + last + "). Check the printer.");
    }
}
