package com.vprint.core;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.util.*;

/** Minimal IPP 2.0 client: Get-Printer-Attributes, Print-Job, Get-Job-Attributes. */
public final class Ipp {
    public static final String PWG = "image/pwg-raster";
    public static final String URF = "image/urf";
    public static final int NOT_FOUND = 0x0406;
    public static final int BUSY = 0x0507;
    private static final Charset UTF8 = Charset.forName("UTF-8");

    /** Nothing reached the printer, so nothing can have printed. */
    public static final class NotSent extends IOException {
        NotSent(String m) { super(m); }
    }

    public static final class Reply {
        public final int status;
        private final Map<String, List<byte[]>> attrs;
        Reply(int status, Map<String, List<byte[]>> attrs) { this.status = status; this.attrs = attrs; }
        public boolean ok() { return status < 0x0100; }
        public List<String> strings(String name) {
            List<String> out = new ArrayList<String>();
            List<byte[]> v = attrs.get(name);
            if (v != null) for (byte[] b : v) out.add(new String(b, UTF8));
            return out;
        }
        public String text(String name) {
            StringBuilder s = new StringBuilder();
            for (String v : strings(name)) s.append(s.length() == 0 ? "" : ", ").append(v);
            return s.toString();
        }
        public int number(String name, int fallback) {
            List<byte[]> v = attrs.get(name);
            if (v == null || v.isEmpty() || v.get(0).length != 4) return fallback;
            return toInt(v.get(0), 0);
        }
        /** Cross-feed resolutions in dots per inch. */
        public List<Integer> resolutions(String name) {
            List<Integer> out = new ArrayList<Integer>();
            List<byte[]> v = attrs.get(name);
            if (v != null) for (byte[] b : v) if (b.length == 9 && b[8] == 3 && toInt(b, 0) == toInt(b, 4)) out.add(toInt(b, 0));
            return out;
        }
        private static int toInt(byte[] b, int at) {
            return ((b[at] & 255) << 24) | ((b[at + 1] & 255) << 16) | ((b[at + 2] & 255) << 8) | (b[at + 3] & 255);
        }
    }

    private final String host;
    private final int port;

    public Ipp(String host, int port) { this.host = host; this.port = port; }

    private static void attr(DataOutputStream d, int tag, String name, byte[] value) throws IOException {
        d.write(tag);
        d.writeShort(name.length());
        d.writeBytes(name);
        d.writeShort(value.length);
        d.write(value);
    }

    private static void str(DataOutputStream d, int tag, String name, String value) throws IOException {
        attr(d, tag, name, value.getBytes(UTF8));
    }

    private ByteArrayOutputStream head(int op) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream d = new DataOutputStream(bytes);
        d.writeShort(0x0200);
        d.writeShort(op);
        d.writeInt(1);
        d.write(1);
        str(d, 0x47, "attributes-charset", "utf-8");
        str(d, 0x48, "attributes-natural-language", "en");
        str(d, 0x45, "printer-uri", "ipp://" + host + ':' + port + "/ipp/print");
        return bytes;
    }

    public Reply printerAttributes() throws IOException {
        ByteArrayOutputStream h = head(0x000B);
        str(new DataOutputStream(h), 0x42, "requesting-user-name", "vprint");
        h.write(3);
        return send(h, null, 8000);
    }

    public Reply jobAttributes(int jobId) throws IOException {
        ByteArrayOutputStream h = head(0x0009);
        DataOutputStream d = new DataOutputStream(h);
        attr(d, 0x21, "job-id", new byte[]{(byte) (jobId >>> 24), (byte) (jobId >>> 16), (byte) (jobId >>> 8), (byte) jobId});
        str(d, 0x42, "requesting-user-name", "vprint");
        d.write(3);
        return send(h, null, 15000);
    }

    public Reply printJob(File doc, String format, String jobName, String media, boolean color) throws IOException {
        ByteArrayOutputStream h = head(0x0002);
        DataOutputStream d = new DataOutputStream(h);
        str(d, 0x42, "requesting-user-name", "vprint");
        str(d, 0x42, "job-name", jobName);
        str(d, 0x49, "document-format", format);
        d.write(2); // job attributes
        str(d, 0x44, "media", media);
        if (color) str(d, 0x44, "print-color-mode", "color");
        d.write(3);
        return send(h, doc, 180000);
    }

    private Reply send(ByteArrayOutputStream head, File doc, int readTimeout) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://" + host + ':' + port + "/ipp/print").openConnection();
        try {
            c.setConnectTimeout(8000);
            c.setReadTimeout(readTimeout);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/ipp");
            // Fixed length also stops HttpURLConnection from silently re-sending a print.
            c.setFixedLengthStreamingMode((int) ((doc == null ? 0 : doc.length()) + head.size()));
            try {
                c.connect();
            } catch (IOException e) {
                throw new NotSent("Cannot connect to the printer at " + host + ':' + port + " (" + e.getMessage() + ')');
            }
            OutputStream o = c.getOutputStream();
            try {
                head.writeTo(o);
                if (doc != null) {
                    InputStream in = new FileInputStream(doc);
                    try {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) >= 0; ) o.write(buf, 0, n);
                    } finally {
                        in.close();
                    }
                }
            } finally {
                o.close();
            }
            int http = c.getResponseCode();
            if (http != 200) throw new NotSent("The printer refused the request: HTTP " + http + " on /ipp/print");
            InputStream in = c.getInputStream();
            try {
                return parse(new DataInputStream(new BufferedInputStream(in)));
            } finally {
                in.close();
            }
        } finally {
            c.disconnect();
        }
    }

    static Reply parse(DataInputStream in) throws IOException {
        in.readShort();
        int status = in.readUnsignedShort();
        in.readInt();
        Map<String, List<byte[]>> attrs = new LinkedHashMap<String, List<byte[]>>();
        String last = "";
        int depth = 0; // inside a collection: skip its members
        for (int tag; (tag = in.read()) >= 0 && tag != 3; ) {
            if (tag < 0x10) continue;
            byte[] name = new byte[in.readUnsignedShort()];
            in.readFully(name);
            byte[] value = new byte[in.readUnsignedShort()];
            in.readFully(value);
            if (tag == 0x34) { depth++; continue; }
            if (tag == 0x37) { depth--; continue; }
            if (depth > 0) continue;
            if (name.length > 0) last = new String(name, UTF8);
            List<byte[]> list = attrs.get(last);
            if (list == null) attrs.put(last, list = new ArrayList<byte[]>());
            list.add(value);
        }
        return new Reply(status, attrs);
    }
}
