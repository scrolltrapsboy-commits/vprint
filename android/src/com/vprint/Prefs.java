package com.vprint;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.util.Base64;
import android.os.Build;
import com.vprint.core.Bridge;
import com.vprint.core.Link;
import java.io.IOException;
import java.security.KeyStore;
import java.util.Date;
import java.util.HashSet;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Settings, job records and the encrypted device token. */
final class Prefs implements Bridge.Store, Link.Keys {
    static final String DEFAULT_URL = "https://vprint-kh67.onrender.com";
    static final String DEFAULT_IP = "192.168.31.108";
    private final SharedPreferences p;

    Prefs(Context c) { p = c.getSharedPreferences("cfg", Context.MODE_PRIVATE); }

    @Override public String get(String k) { return p.getString(k, ""); }
    @Override public void put(String k, String v) { p.edit().putString(k, v).commit(); }
    @Override public void remove(String k) { p.edit().remove(k).commit(); }
    @Override public Set<String> keys() { return new HashSet<String>(p.getAll().keySet()); }

    String url() { return get("url").length() == 0 ? DEFAULT_URL : get("url"); }
    String ip() { return get("ip").length() == 0 ? DEFAULT_IP : get("ip"); }
    int port() {
        try {
            int n = Integer.parseInt(get("port"));
            if (n > 0 && n < 65536) return n;
        } catch (NumberFormatException ignored) { }
        return 631;
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey k = (SecretKey) store.getKey("vp", null);
        if (k != null) return k;
        KeyGenerator g = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder("vp", 3).setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return g.generateKey();
    }

    @Override public String token() { return secret("token"); }
    @Override public String registrationKey() { return secret("regkey"); }
    @Override public String deviceName() { return Build.MODEL; }

    @Override public void saveToken(String v) throws IOException {
        try {
            setSecret("token", v);
        } catch (Exception e) {
            throw new IOException("Could not store the token: " + e.getMessage());
        }
    }

    private String secret(String name) {
        try {
            String[] parts = get(name).split(":");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    void setSecret(String name, String v) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        put(name, Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ':'
                + Base64.encodeToString(c.doFinal(v.getBytes("UTF-8")), Base64.NO_WRAP));
    }

    synchronized void log(String message) {
        String[] old = get("log").split("\n");
        StringBuilder s = new StringBuilder().append(new Date()).append("  ").append(message);
        for (int i = 0; i < old.length && i < 199; i++) s.append('\n').append(old[i]);
        put("log", s.toString());
    }
}
