package com.vprint.core;

import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/** Heartbeat that registers again by itself when the server no longer accepts the tablet. */
public final class Link {
    public interface Keys {
        String token();
        void saveToken(String token) throws IOException;
        String registrationKey();   // "" when not saved
        String deviceName();
    }

    private final String url;
    private final Keys keys;

    public Link(String url, Keys keys) { this.url = url; this.keys = keys; }

    public void beat(Printer printer) throws IOException {
        try {
            send(printer);
        } catch (Api.HttpError e) {
            if (e.code != 401 || keys.registrationKey().length() == 0) throw e;
            register();
            send(printer);
        }
    }

    public void register() throws IOException {
        try {
            JSONObject reply = new Api(url, keys.registrationKey())
                    .post("/register", new JSONObject().put("name", keys.deviceName()));
            keys.saveToken(reply.getString("deviceToken"));
        } catch (JSONException e) {
            throw new IOException("Unexpected reply while registering: " + e.getMessage());
        }
    }

    private void send(Printer p) throws IOException {
        try {
            new Api(url, keys.token()).post("/heartbeat", new JSONObject().put("printer",
                    new JSONObject().put("online", p.ready).put("detail", p.detail)));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
