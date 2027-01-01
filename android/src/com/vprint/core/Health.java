package com.vprint.core;

/** Screen colour. A short dropout is amber; red means something needs a person. */
public final class Health {
    public static final int GREEN = 0, AMBER = 1, RED = 2;
    public static final long GRACE_MILLIS = 90000;

    public static int level(long now, long serverOk, long printerOk, boolean keyRejected) {
        if (keyRejected) return RED;
        long oldest = Math.min(serverOk, printerOk);
        long age = now - oldest;
        if (age > GRACE_MILLIS) return RED;
        return age > 45000 ? AMBER : GREEN;
    }
}
