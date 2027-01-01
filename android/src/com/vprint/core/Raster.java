package com.vprint.core;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;

/** Writes PWG raster or Apple raster (URF) from rendered pages. */
public final class Raster {
    public static final class Paper {
        public final String media;
        public final int ptW, ptH;
        private final int w100, h100;
        Paper(String media, int ptW, int ptH, int w100, int h100) {
            this.media = media; this.ptW = ptW; this.ptH = ptH; this.w100 = w100; this.h100 = h100;
        }
        public int width(int dpi) { return (int) Math.round(w100 * dpi / 2540.0); }
        public int height(int dpi) { return (int) Math.round(h100 * dpi / 2540.0); }
    }

    public static Paper paper(String name) {
        if ("A4".equalsIgnoreCase(name)) return new Paper("iso_a4_210x297mm", 595, 842, 21000, 29700);
        if ("LETTER".equalsIgnoreCase(name)) return new Paper("na_letter_8.5x11in", 612, 792, 21590, 27940);
        if ("4X6".equalsIgnoreCase(name)) return new Paper("na_index-4x6_4x6in", 288, 432, 10160, 15240);
        throw new IllegalArgumentException("Unsupported paper size " + name);
    }

    public interface Sheet {
        /** Fill one row of ARGB pixels. */
        void row(int y, int[] into);
        void close();
    }

    public interface Pages {
        int count();
        /** Page fitted onto a white sheet of exactly this size. */
        Sheet render(int index, int width, int height) throws Exception;
        void close();
    }

    public interface Renderer {
        Pages open(File document) throws Exception;
    }

    private static final Charset ASCII = Charset.forName("US-ASCII");

    public static void write(Pages pages, File out, Printer printer, Paper paper, int copies) throws Exception {
        int dpi = printer.dpi;
        // Render at no more than 300 dpi to keep memory sane, then repeat pixels.
        int scale = dpi > 300 && dpi % 300 == 0 ? dpi / 300 : 1;
        int w = paper.width(dpi), h = paper.height(dpi);
        int total = pages.count() * copies;
        if (total < 1) throw new IOException("The document has no pages");
        boolean pwg = printer.format.equals(Ipp.PWG);
        File body = new File(out.getPath() + ".pages");
        try {
            OutputStream b = new BufferedOutputStream(new FileOutputStream(body), 65536);
            try {
                for (int i = 0; i < pages.count(); i++) {
                    Sheet sheet = pages.render(i, paper.width(dpi / scale), paper.height(dpi / scale));
                    try {
                        b.write(pwg ? pwgHeader(w, h, dpi, printer.color, paper, total) : urfHeader(w, h, dpi, printer.color));
                        pixels(b, sheet, w, h, scale, paper.width(dpi / scale), paper.height(dpi / scale), printer.color);
                    } finally {
                        sheet.close();
                    }
                }
            } finally {
                b.close();
            }
            OutputStream o = new FileOutputStream(out);
            try {
                if (pwg) o.write("RaS2".getBytes(ASCII));
                else o.write(ByteBuffer.allocate(12).put("UNIRAST\0".getBytes(ASCII)).putInt(total).array());
                byte[] buf = new byte[65536];
                for (int c = 0; c < copies; c++) {
                    InputStream in = new FileInputStream(body);
                    try {
                        for (int n; (n = in.read(buf)) >= 0; ) o.write(buf, 0, n);
                    } finally {
                        in.close();
                    }
                }
            } finally {
                o.close();
            }
        } finally {
            body.delete();
        }
    }

    private static byte[] pwgHeader(int w, int h, int dpi, boolean color, Paper p, int total) {
        ByteBuffer b = ByteBuffer.allocate(1796);
        b.put("PwgRaster".getBytes(ASCII));
        int bytes = color ? 3 : 1;
        int[][] fields = {{276, dpi}, {280, dpi}, {340, 1}, {352, p.ptW}, {356, p.ptH}, {372, w}, {376, h},
                {384, 8}, {388, 8 * bytes}, {392, w * bytes}, {400, color ? 19 : 18}, {420, bytes},
                {452, total}, {456, 1}, {460, 1}};
        for (int[] f : fields) b.putInt(f[0], f[1]);
        b.position(1732);
        b.put(p.media.getBytes(ASCII));
        return b.array();
    }

    private static byte[] urfHeader(int w, int h, int dpi, boolean color) {
        ByteBuffer b = ByteBuffer.allocate(32);
        b.put(0, (byte) (color ? 24 : 8));
        b.put(1, (byte) (color ? 1 : 0));
        b.put(2, (byte) 1);  // one-sided
        b.put(3, (byte) 4);  // normal quality
        b.putInt(12, w).putInt(16, h).putInt(20, dpi);
        return b.array();
    }

    private static void pixels(OutputStream o, Sheet sheet, int w, int h, int scale, int sw, int sh, boolean color)
            throws IOException {
        int[] source = new int[sw], row = new int[w], previous = new int[w];
        int repeats = 0;
        boolean have = false;
        for (int y = 0; y < h; y++) {
            sheet.row(Math.min(y / scale, sh - 1), source);
            for (int x = 0; x < w; x++) {
                int p = source[Math.min(x / scale, sw - 1)] & 0xFFFFFF;
                row[x] = color ? p : (((p >> 16) * 77 + ((p >> 8) & 255) * 150 + (p & 255) * 29) >> 8);
            }
            if (have && repeats < 255 && java.util.Arrays.equals(row, previous)) {
                repeats++;
                continue;
            }
            if (have) line(o, previous, repeats, color);
            int[] swap = previous;
            previous = row;
            row = swap;
            repeats = 0;
            have = true;
        }
        line(o, previous, repeats, color);
    }

    private static void pixel(OutputStream o, int p, boolean color) throws IOException {
        if (color) {
            o.write(p >> 16);
            o.write(p >> 8);
        }
        o.write(p);
    }

    private static void line(OutputStream o, int[] row, int repeats, boolean color) throws IOException {
        o.write(repeats);
        for (int x = 0; x < row.length; ) {
            int n = 1;
            while (n < 128 && x + n < row.length && row[x + n] == row[x]) n++;
            if (n > 1 || x + 1 == row.length) {
                o.write(n - 1);
                pixel(o, row[x], color);
            } else {
                while (n < 128 && x + n < row.length && !(x + n + 1 < row.length && row[x + n] == row[x + n + 1])) n++;
                if (n == 1) {
                    o.write(0);
                    pixel(o, row[x], color);
                } else {
                    o.write(257 - n);
                    for (int i = 0; i < n; i++) pixel(o, row[x + i], color);
                }
            }
            x += n;
        }
    }
}
