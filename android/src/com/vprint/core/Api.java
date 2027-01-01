package com.vprint.core;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONException;
import org.json.JSONObject;

/** The Flask bridge API. */
public final class Api {
    public static final class HttpError extends IOException {
        public final int code;
        HttpError(int code, String m) { super(m); this.code = code; }
    }

    private final String base;
    private final String token;

    public Api(String base, String token) {
        this.base = base.replaceAll("/+$", "") + "/api/print-bridge";
        this.token = token;
    }

    private HttpURLConnection open(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(75000); // a sleeping free-tier server can take a minute to wake
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Authorization", "Bearer " + token);
        return c;
    }

    private static void check(HttpURLConnection c) throws IOException {
        int code = c.getResponseCode();
        if (code >= 200 && code < 300) return;
        String message = "Server error HTTP " + code;
        InputStream e = c.getErrorStream();
        if (e != null) {
            try {
                message = new JSONObject(read(e)).optString("error", message);
            } catch (JSONException ignored) {
            } finally {
                e.close();
            }
        }
        throw new HttpError(code, message);
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) >= 0; ) {
            out.write(buf, 0, n);
            if (out.size() > 1000000) throw new IOException("Server reply too large");
        }
        return new String(out.toByteArray(), "UTF-8");
    }

    private JSONObject json(HttpURLConnection c) throws IOException {
        // No disconnect(): closing the stream keeps the TLS connection for reuse,
        // so the tablet does not repeat a handshake for every request.
            check(c);
            InputStream in = c.getInputStream();
            try {
                return new JSONObject(read(in));
            } catch (JSONException e) {
                throw new IOException("The server did not return JSON. Check the backend URL.");
            } finally {
                in.close();
            }
    }

    public JSONObject get(String path) throws IOException {
        return json(open(path));
    }

    public JSONObject post(String path, JSONObject body) throws IOException {
        HttpURLConnection c = open(path);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        byte[] bytes = body.toString().getBytes("UTF-8");
        c.setFixedLengthStreamingMode(bytes.length);
        OutputStream o = c.getOutputStream();
        try {
            o.write(bytes);
        } finally {
            o.close();
        }
        return json(c);
    }

    /** Download and verify size and SHA-256 when the server provides them. */
    public void download(String jobId, File to, long size, String sha256) throws IOException {
        HttpURLConnection c = open("/jobs/" + jobId + "/download");
        try {
            check(c);
            MessageDigest digest;
            try {
                digest = MessageDigest.getInstance("SHA-256");
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IOException(e.getMessage());
            }
            long total = 0;
            InputStream in = c.getInputStream();
            OutputStream out = new FileOutputStream(to);
            try {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) >= 0; ) {
                    total += n;
                    if (total > 50L * 1024 * 1024) throw new IOException("Document over 50 MB");
                    digest.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            } finally {
                out.close();
                in.close();
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b & 255));
            if (size > 0 && total != size) throw new IOException("Download incomplete: " + total + " of " + size + " bytes");
            if (sha256.length() > 0 && !sha256.equals(hex.toString())) throw new IOException("Download corrupted (checksum mismatch)");
        } finally {
            c.disconnect();
        }
    }
}
