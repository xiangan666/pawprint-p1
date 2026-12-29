package net.pawprint.p1;

import java.util.UUID;

/** Only a connection which was previously usable is eligible for recovery. */
final class PrinterLink {
    private int attempts, missed, queued;
    private long since = -1;
    private boolean eligible;

    void opened(long now) {
        if (since < 0) since = now;
        missed = 0;
        eligible = true;
    }

    boolean lost(boolean open) {
        missed = open ? 0 : missed + 1;
        return missed >= 3;
    }

    int retry(long now) {
        if (!eligible) return 0;
        if (since >= 0 && now - since >= 60000) attempts = 0;
        since = -1;
        missed = 0;
        if (attempts == 3) return 0;
        return 1500 << attempts++;
    }

    int attempt() { return attempts; }

    // The SDK only echoes PAGE_KEY. Reserve even keys for queued labels, odd
    // keys for one-off jobs and calibration, with no replay in a live session.
    boolean claim(int job, int key) {
        if (job >= -queued || job < -32767 || key != -2 * job) return false;
        queued = -job;
        return true;
    }

    int queued() { return queued; }

    static UUID bluetoothUuid(int assigned) {
        return new UUID(((long) assigned << 32) | 0x1000L, 0x800000805f9b34fbL);
    }

    static int percent(byte[] value) {
        if (value == null || value.length != 1) return -1;
        int n = value[0] & 255;
        return n <= 100 ? n : -1;
    }
}
