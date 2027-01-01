package com.vprint;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import com.vprint.core.Api;
import com.vprint.core.Bridge;
import com.vprint.core.Ipp;
import com.vprint.core.Link;
import com.vprint.core.Printer;

/** Foreground service with separate heartbeat and print threads, so printing never looks like going offline. */
public final class BridgeService extends Service {
    /** Guards against a second worker printing while an old one is still finishing. */
    private static final Object PRINTING = new Object();
    private volatile int generation;
    private boolean started;
    private Prefs prefs;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;
    private ConnectivityManager.NetworkCallback network;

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
            // The Wi-Fi radio stays in power saving except while a job is printing.
            wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE))
                    .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "vp:wifi");
            wifi.setReferenceCounted(false);
            network = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) {
                    synchronized (kick) { kick.notifyAll(); }
                }
            };
            getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(network);
            Status.serverOk = Status.printerOk = System.currentTimeMillis();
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
        synchronized (kick) { kick.notifyAll(); }
        if (network != null) getSystemService(ConnectivityManager.class).unregisterNetworkCallback(network);
        network = null;
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    private void fastWifi(boolean on) {
        if (on && !wifi.isHeld()) wifi.acquire();
        else if (!on && wifi.isHeld()) wifi.release();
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

    private final Object kick = new Object();

    /** Every 30 s when healthy; quick retries after a dropout or when the network returns. */
    private void heartbeat(int mine) {
        int failures = 0, printerFailures = 0;
        long lastSearch = 0;
        while (alive(mine)) {
            Printer p = Printer.check(new Ipp(prefs.ip(), prefs.port()));
            Status.printer = p.detail;
            if (p.ready) {
                Status.printerOk = System.currentTimeMillis();
                printerFailures = 0;
                if (p.model.length() > 0 && !p.model.equals(prefs.get("model"))) prefs.put("model", p.model);
            } else if (++printerFailures >= 3 && p.detail.startsWith("Cannot connect")
                    && System.currentTimeMillis() - lastSearch > 300000) {
                lastSearch = System.currentTimeMillis();
                Finder.find(this, prefs);
            }
            long wait = 30000;
            try {
                new Link(prefs.url(), prefs).beat(p);
                Status.serverOk = System.currentTimeMillis();
                Status.server = "Connected";
                Status.keyRejected = false;
                failures = 0;
            } catch (Api.HttpError e) {
                Status.keyRejected = e.code == 401;
                Status.server = e.code == 401
                        ? "Registration key rejected: enter it again and tap Save and connect" : e.getMessage();
                wait = e.code == 401 ? 60000 : backoff(++failures);
            } catch (Exception e) {
                Status.server = "Reconnecting: " + e.getMessage();
                wait = backoff(++failures);
            }
            synchronized (kick) {
                try {
                    kick.wait(p.ready ? wait : Math.min(wait, 15000));
                } catch (InterruptedException ignored) { }
            }
        }
    }

    private static long backoff(int failures) {
        return Math.min(30000L, 2000L << Math.min(failures, 4));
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
                            @Override public void current(String id) {
                                prefs.put("current", id);
                                fastWifi(id.length() > 0);
                            }
                        }, new Bridge.Running() {
                            @Override public boolean running() { return alive(mine); }
                        });
                    }
                    show(bridge.poll());
                    if (bridge.backOff()) pause(8000);
                } catch (InterruptedException e) {
                    return;
                } catch (Throwable e) {
                    show("Error: " + e.getMessage());
                    pause(8000);
                }
            }
        }
    }

    private static void pause(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException ignored) { }
    }
}
