package com.vprint;

/** Live values for the screen. Kept in memory: writing them to flash every few seconds is waste. */
final class Status {
    static volatile long serverOk, printerOk;
    static volatile boolean keyRejected;
    static volatile String server = "Starting", printer = "Not checked yet";
}
