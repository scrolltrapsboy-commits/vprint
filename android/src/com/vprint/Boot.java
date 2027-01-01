package com.vprint;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class Boot extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (new Prefs(c).get("on").equals("1")) c.startForegroundService(new Intent(c, BridgeService.class));
    }
}
