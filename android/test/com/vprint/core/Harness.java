package com.vprint.core;

import java.io.*;
import java.util.*;
import org.json.JSONObject;

/** Desktop stand-in for BridgeService: same core classes, file-backed store, synthetic page renderer. */
public final class Harness {
    static final class FileStore implements Bridge.Store {
        final File file; final Properties p = new Properties();
        FileStore(File f) throws IOException { file = f; if (f.exists()) { InputStream in = new FileInputStream(f); p.load(in); in.close(); } }
        public synchronized String get(String k) { return p.getProperty(k, ""); }
        public synchronized void put(String k, String v) { p.setProperty(k, v); save(); }
        public synchronized void remove(String k) { p.remove(k); save(); }
        public synchronized Set<String> keys() { return new HashSet<String>(p.stringPropertyNames()); }
        private void save() { try { OutputStream o = new FileOutputStream(file); p.store(o, null); o.close(); } catch (IOException e) { throw new RuntimeException(e); } }
    }

    /** Deterministic test page: white margin, solid bar, noisy block (exercises literal and repeat runs). */
    static int pixel(int page, int x, int y, int w, int h) {
        if (y > h / 10 && y < h / 5) return 0xFF000000 | (page == 0 ? 0xCC0000 : 0x0000CC);
        if (y > h / 2 && y < h / 2 + 64 && x > 100 && x < 700) return 0xFF000000 | ((x * 7919 + y * 104729) % 0x1000000 & ((x / 50 % 2 == 0) ? 0xFFFFFF : 0xC0C0C0));
        return 0xFFFFFFFF;
    }

    static Raster.Renderer renderer(final int pages) {
        return new Raster.Renderer() {
            public Raster.Pages open(File f) throws Exception {
                if (System.getenv("KEEP_DOCS") != null) java.nio.file.Files.copy(f.toPath(),
                        new File(System.getenv("KEEP_DOCS"), System.nanoTime() + ".pdf").toPath());
                byte[] head = new byte[5]; DataInputStream in = new DataInputStream(new FileInputStream(f)); in.readFully(head); in.close();
                if (!new String(head).equals("%PDF-")) throw new IOException("Not a PDF");
                if (new String(java.nio.file.Files.readAllBytes(f.toPath())).contains("CORRUPT")) throw new IOException("Corrupt PDF");
                return new Raster.Pages() {
                    public int count() { return pages; }
                    public Raster.Sheet render(final int i, final int w, final int h) {
                        return new Raster.Sheet() {
                            public void row(int y, int[] into) { for (int x = 0; x < w; x++) into[x] = pixel(i, x, y, w, h); }
                            public void close() { }
                        };
                    }
                    public void close() { }
                };
            }
        };
    }

    static Bridge bridge(String server, String token, int printerPort, FileStore store, File dir) {
        Bridge b = new Bridge(new Api(server, token), new Ipp("127.0.0.1", printerPort), store, renderer(2), dir,
                new Bridge.Listener() {
                    public void log(String m) { System.out.println("LOG " + m); }
                    public void current(String id) { }
                }, new Bridge.Running() { public boolean running() { return true; } });
        b.pollMillis = 300; b.printTimeoutMillis = 40000;
        return b;
    }

    public static void main(String[] a) throws Exception {
        final String server = a[0], key = a[1];
        final int printerPort = Integer.parseInt(a[2]);
        File dir = new File(a[3]); dir.mkdirs();
        FileStore store = new FileStore(new File(dir, "store"));
        final Link.Keys keys = new Link.Keys() {
            public String token() { return store.get("token"); }
            public void saveToken(String t) { store.put("token", t); System.out.println("REGISTERED"); }
            public String registrationKey() { return key; }
            public String deviceName() { return "harness"; }
        };
        if (keys.token().length() == 0) new Link(server, keys).register();
        Thread beat = new Thread() {
            public void run() {
                while (true) {
                    try {
                        new Link(server, keys).beat(Printer.check(new Ipp("127.0.0.1", printerPort)));
                        Thread.sleep(1000);
                    } catch (Exception e) { try { Thread.sleep(500); } catch (InterruptedException x) { return; } }
                }
            }
        };
        beat.setDaemon(true); beat.start();
        Bridge b = null;
        String built = "";
        String last = "";
        while (true) {
            String s;
            if (!keys.token().equals(built)) {
                built = keys.token();
                b = bridge(server, built, printerPort, store, dir);
            }
            try { s = b.poll(); System.out.println("POLL"); } catch (Exception e) { s = "Error: " + e.getMessage(); }
            if (!s.equals(last)) System.out.println("STATE " + s);
            last = s;
            if (b.backOff()) Thread.sleep(500);
        }
    }
}
