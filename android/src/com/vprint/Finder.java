package com.vprint;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import com.vprint.core.Ipp;
import com.vprint.core.Printer;
import java.util.ArrayList;
import java.util.List;

/** Looks for the same printer on the network after its IP address changed. */
final class Finder {
    static void find(Context context, Prefs prefs) {
        final NsdManager nsd = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
        final List<NsdServiceInfo> found = new ArrayList<NsdServiceInfo>();
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override public void onServiceFound(NsdServiceInfo s) { synchronized (found) { found.add(s); } }
            @Override public void onServiceLost(NsdServiceInfo s) { }
            @Override public void onDiscoveryStarted(String type) { }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onStartDiscoveryFailed(String type, int error) { }
            @Override public void onStopDiscoveryFailed(String type, int error) { }
        };
        try {
            nsd.discoverServices("_ipp._tcp.", NsdManager.PROTOCOL_DNS_SD, listener);
            Thread.sleep(6000);
            nsd.stopServiceDiscovery(listener);
            List<NsdServiceInfo> copy;
            synchronized (found) { copy = new ArrayList<NsdServiceInfo>(found); }
            String wanted = prefs.get("model");
            for (NsdServiceInfo s : copy) {
                NsdServiceInfo r = resolve(nsd, s);
                if (r == null || r.getHost() == null) continue;
                String host = r.getHost().getHostAddress();
                if (host.indexOf(':') >= 0) continue; // IPv4 only
                Printer p = Printer.check(new Ipp(host, r.getPort()));
                // Never switch to a different kind of printer.
                boolean same = wanted.length() > 0 ? wanted.equals(p.model) : p.model.contains("DCP-T510W");
                if (p.ready && same) {
                    prefs.put("ip", host);
                    prefs.put("port", String.valueOf(r.getPort()));
                    prefs.log("Printer found at its new address " + host);
                    return;
                }
            }
        } catch (InterruptedException ignored) {
        } catch (RuntimeException e) {
            prefs.log("Printer search failed: " + e.getMessage());
        }
    }

    private static NsdServiceInfo resolve(NsdManager nsd, NsdServiceInfo service) throws InterruptedException {
        final NsdServiceInfo[] out = new NsdServiceInfo[1];
        final java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        nsd.resolveService(service, new NsdManager.ResolveListener() {
            @Override public void onResolveFailed(NsdServiceInfo s, int error) { done.countDown(); }
            @Override public void onServiceResolved(NsdServiceInfo s) { out[0] = s; done.countDown(); }
        });
        done.await(5, java.util.concurrent.TimeUnit.SECONDS);
        return out[0];
    }
}
