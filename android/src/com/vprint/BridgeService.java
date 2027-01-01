package com.vprint;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import com.vprint.core.Api;
import com.vprint.core.Bridge;
import com.vprint.core.Ipp;
import com.vprint.core.Printer;
import java.util.Date;
import org.json.JSONObject;

/** Foreground service with separate heartbeat and print threads, so printing never looks like going offline. */
public final class BridgeService extends Service {
    /** Guards against a second worker printing while an old one is still finishing. */
    private static final Object PRINTING = new Object();
    private volatile int generation;
    private boolean started;
    private Prefs prefs;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        prefs = new Prefs(this);
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("b", "Print bridge", NotificationManager.IMPORTANCE_LOW));
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, note("Starting"), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(1, note("Starting"));
        if (!started) {
            started = true;
            wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vp:bridge");
            wake.acquire();
            wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE))
                    .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "vp:wifi");
            wifi.acquire();
            final int mine = ++generation;
            new Thread("heartbeat") {
                @Override public void run() { heartbeat(mine); }
            }.start();
            new Thread("printer") {
                @Override public void run() { work(mine); }
            }.start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        generation++;
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    private boolean alive(int mine) { return mine == generation && prefs.get("on").equals("1"); }

    private Notification note(String text) {
        return new Notification.Builder(this, "b").setContentTitle("V PRINT CONNECT").setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setSmallIcon(android.R.drawable.stat_sys_upload).setOngoing(true).build();
    }

    private void show(String state) {
        if (!state.equals(prefs.get("state"))) {
            prefs.put("state", state);
            prefs.log(state);
            getSystemService(NotificationManager.class).notify(1, note(state));
        }
    }

    private void heartbeat(int mine) {
        while (alive(mine)) {
            try {
                Printer p = Printer.check(new Ipp(prefs.ip(), prefs.port()));
                prefs.put("printer", p.detail);
                new Api(prefs.url(), prefs.token()).post("/heartbeat",
                        new JSONObject().put("printer", new JSONObject().put("online", p.ready).put("detail", p.detail)));
                prefs.put("beat", new Date().toString());
                prefs.put("server", "Connected");
            } catch (Api.HttpError e) {
                prefs.put("server", e.code == 401
                        ? "Not registered: enter the registration key and tap Save and register" : e.getMessage());
            } catch (Exception e) {
                prefs.put("server", "Cannot reach server: " + e.getMessage());
            }
            pause(10000);
        }
    }

    private void work(final int mine) {
        synchronized (PRINTING) {
            Bridge bridge = null;
            String built = "";
            while (alive(mine)) {
                try {
                    String config = prefs.url() + '|' + prefs.token() + '|' + prefs.ip() + '|' + prefs.port();
                    if (!config.equals(built)) {
                        built = config;
                        bridge = new Bridge(new Api(prefs.url(), prefs.token()), new Ipp(prefs.ip(), prefs.port()), prefs,
                                new Documents(), getCacheDir(), new Bridge.Listener() {
                            @Override public void log(String m) { prefs.log(m); }
                            @Override public void current(String id) { prefs.put("current", id); }
                        }, new Bridge.Running() {
                            @Override public boolean running() { return alive(mine); }
                        });
                    }
                    show(bridge.poll());
                } catch (InterruptedException e) {
                    return;
                } catch (Throwable e) {
                    show("Error: " + e.getMessage());
                }
                pause(5000);
            }
        }
    }

    private static void pause(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException ignored) { }
    }
}
