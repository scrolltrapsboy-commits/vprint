package com.vprint;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.vprint.core.Health;
import com.vprint.core.Ipp;
import com.vprint.core.Link;
import com.vprint.core.Printer;

public final class MainActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private LinearLayout box;
    private Prefs prefs;
    private EditText url, key, ip, port;
    private TextView status, test, log;
    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            boolean on = prefs.get("on").equals("1");
            boolean restricted = !getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
            int level = on ? Health.level(System.currentTimeMillis(), Status.serverOk, Status.printerOk, Status.keyRejected) : Health.RED;
            status.setTextColor(level == Health.GREEN ? 0xFF2E7D32 : level == Health.AMBER ? 0xFFB26A00 : 0xFFC62828);
            status.setText("V PRINT CONNECT 0.4\nBridge: " + (on ? prefs.get("state") : "Stopped")
                    + "\nServer: " + Status.server
                    + "\nPrinter " + prefs.ip() + ':' + prefs.port() + " (IPP): " + Status.printer
                    + "\nPrinting: " + (prefs.get("current").length() == 0 ? "none" : prefs.get("current"))
                    + (restricted ? "\n\nBattery optimisation is ON: Android may stop the bridge. Tap Allow unrestricted battery." : ""));
            String history = prefs.get("log");
            if (!history.contentEquals(log.getText())) log.setText(history);
            handler.postDelayed(this, 2000);
        }
    };

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = new Prefs(this);
        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(32, 32, 32, 32);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);
        status = text("");
        url = field("Backend URL (https://...)", prefs.url(), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        key = field("Registration key (saved encrypted; blank = keep)", "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        ip = field("Printer IP address", prefs.ip(), InputType.TYPE_CLASS_TEXT);
        port = field("Printer IPP port (normally 631)", String.valueOf(prefs.port()), InputType.TYPE_CLASS_NUMBER);
        button("Save and connect", new View.OnClickListener() {
            @Override public void onClick(View v) { if (save()) connect(); }
        });
        button("Test printer", new View.OnClickListener() {
            @Override public void onClick(View v) { if (save()) testPrinter(); }
        });
        test = text("");
        button("Start bridge", new View.OnClickListener() {
            @Override public void onClick(View v) { if (save()) start(); }
        });
        button("Stop bridge", new View.OnClickListener() {
            @Override public void onClick(View v) {
                prefs.put("on", "0");
                stopService(new Intent(MainActivity.this, BridgeService.class));
            }
        });
        button("Allow unrestricted battery", new View.OnClickListener() {
            @Override public void onClick(View v) {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + getPackageName())));
            }
        });
        button("Export log", new View.OnClickListener() {
            @Override public void onClick(View v) {
                startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_TEXT, prefs.get("log")), "Export"));
            }
        });
        log = text("");
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        // Once set up, opening the app is enough; only Stop bridge keeps it off.
        if (!prefs.get("on").equals("0") && prefs.token().length() > 0) start();
    }

    @Override protected void onResume() { super.onResume(); handler.post(refresh); }
    @Override protected void onPause() { super.onPause(); handler.removeCallbacks(refresh); }

    private boolean save() {
        String u = url.getText().toString().trim();
        if (!u.startsWith("https://")) { url.setError("The backend URL must start with https://"); return false; }
        int n;
        try {
            n = Integer.parseInt(port.getText().toString().trim());
        } catch (NumberFormatException e) {
            n = 0;
        }
        if (n < 1 || n > 65535) { port.setError("Enter a port from 1 to 65535"); return false; }
        if (n == 9100) { port.setError("9100 cannot confirm printing. Use the IPP port, 631."); return false; }
        prefs.put("url", u);
        prefs.put("ip", ip.getText().toString().trim());
        prefs.put("port", String.valueOf(n));
        return true;
    }

    private void start() {
        prefs.put("on", "1");
        startForegroundService(new Intent(this, BridgeService.class));
        if (prefs.get("askedBattery").length() == 0
                && !getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName())) {
            prefs.put("askedBattery", "1");
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getPackageName())));
        }
    }

    private void connect() {
        final String k = key.getText().toString().trim();
        key.setText("");
        if (k.length() == 0) {
            if (prefs.token().length() > 0) start(); else toast("Enter the registration key");
            return;
        }
        new Thread() {
            @Override public void run() {
                try {
                    prefs.setSecret("regkey", k);
                    new Link(prefs.url(), prefs).register();
                    Status.keyRejected = false;
                    toast("Registered");
                    runOnUiThread(new Runnable() {
                        @Override public void run() { start(); }
                    });
                } catch (Exception e) {
                    toast("Registration failed: " + e.getMessage());
                }
            }
        }.start();
    }

    private void testPrinter() {
        test.setText("Testing...");
        new Thread() {
            @Override public void run() {
                final String result = Printer.check(new Ipp(prefs.ip(), prefs.port())).detail;
                prefs.log("Printer test: " + result);
                runOnUiThread(new Runnable() {
                    @Override public void run() { test.setText(result); }
                });
            }
        }.start();
    }

    private TextView text(String s) {
        TextView t = new TextView(this);
        t.setTextSize(16);
        t.setText(s);
        box.addView(t);
        return t;
    }

    private EditText field(String label, String value, int type) {
        text(label);
        EditText e = new EditText(this);
        e.setInputType(type);
        e.setText(value);
        box.addView(e);
        return e;
    }

    private void button(String label, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(label);
        b.setOnClickListener(l);
        box.addView(b);
    }

    private void toast(final String m) {
        runOnUiThread(new Runnable() {
            @Override public void run() { Toast.makeText(MainActivity.this, m, Toast.LENGTH_LONG).show(); }
        });
    }
}
