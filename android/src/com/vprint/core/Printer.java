package com.vprint.core;

import java.io.IOException;
import java.util.*;

/** What the printer told us it can do, and whether it can print right now. */
public final class Printer {
    public final boolean ready;
    public final String detail;
    public final String format;
    public final int dpi;
    public final boolean color;
    /** Make and model, used to find the same printer again if its address changes. */
    public String model = "";

    private Printer(boolean ready, String detail, String format, int dpi, boolean color) {
        this.ready = ready; this.detail = detail; this.format = format; this.dpi = dpi; this.color = color;
    }

    private static Printer no(String why) { return new Printer(false, why, null, 0, false); }

    public static Printer check(Ipp ipp) {
        Ipp.Reply r;
        try {
            r = ipp.printerAttributes();
        } catch (Ipp.NotSent e) {
            return no(e.getMessage());
        } catch (IOException e) {
            return no("No usable reply from the printer (" + e.getMessage() + ")");
        } catch (RuntimeException e) {
            return no("Unreadable reply from the printer: " + e);
        }
        if (!r.ok()) return no("Printer returned IPP error 0x" + Integer.toHexString(r.status));
        List<String> formats = r.strings("document-format-supported");
        String format;
        int dpi;
        boolean color;
        if (formats.contains(Ipp.PWG)) {
            format = Ipp.PWG;
            dpi = pickDpi(r.resolutions("pwg-raster-document-resolution-supported"));
            List<String> types = r.strings("pwg-raster-document-type-supported");
            color = types.isEmpty() || types.contains("srgb_8");
            if (!color && !types.contains("sgray_8")) return no("Unsupported PWG colour types: " + types);
        } else if (formats.contains(Ipp.URF)) {
            format = Ipp.URF;
            List<Integer> found = new ArrayList<Integer>();
            color = false;
            for (String k : r.strings("urf-supported")) {
                if (k.startsWith("SRGB24")) color = true;
                if (k.startsWith("RS")) for (String n : k.substring(2).split("-")) {
                    try { found.add(Integer.parseInt(n)); } catch (NumberFormatException ignored) { }
                }
            }
            dpi = pickDpi(found);
        } else {
            return no("Printer offers neither PWG raster nor Apple raster. It offers: " + formats);
        }
        List<String> reasons = r.strings("printer-state-reasons");
        boolean stopped = r.number("printer-state", 3) == 5;
        for (String s : reasons) stopped |= s.endsWith("-error");
        if (stopped) return new Printer(false, "Printer stopped: " + describe(reasons), format, dpi, color);
        String kind = format.equals(Ipp.PWG) ? "PWG raster" : "Apple raster";
        Printer p = new Printer(true, "Ready: " + kind + ' ' + dpi + " dpi " + (color ? "colour" : "greyscale"), format, dpi, color);
        p.model = r.text("printer-make-and-model");
        return p;
    }

    /** 300 if offered, else the smallest above it, else the largest; 300 if the printer does not say. */
    private static int pickDpi(List<Integer> offered) {
        if (offered.isEmpty() || offered.contains(300)) return 300;
        List<Integer> sorted = new ArrayList<Integer>(offered);
        Collections.sort(sorted);
        for (int d : sorted) if (d > 300) return d;
        return sorted.get(sorted.size() - 1);
    }

    public static String describe(List<String> reasons) {
        String[][] words = {{"media-empty", "out of paper"}, {"media-needed", "load paper"}, {"media-jam", "paper jam"},
                {"cover-open", "cover open"}, {"door-open", "door open"}, {"marker-supply-empty", "out of ink"},
                {"input-tray-missing", "paper tray missing"}};
        List<String> out = new ArrayList<String>();
        for (String r : reasons) {
            if (r.equals("none")) continue;
            String text = r;
            for (String[] w : words) if (r.startsWith(w[0])) text = w[1];
            if (!out.contains(text)) out.add(text);
        }
        if (out.isEmpty()) return "no reason given";
        StringBuilder s = new StringBuilder();
        for (String w : out) s.append(s.length() == 0 ? "" : ", ").append(w);
        return s.toString();
    }
}
