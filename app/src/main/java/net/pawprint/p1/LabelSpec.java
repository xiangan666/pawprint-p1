package net.pawprint.p1;

/** A P1 has eight addressable dots per mm. The UI displays one-based settings. */
final class LabelSpec {
    final int dotsWide, dotsHigh, copies, darkness, speed, gap100, shiftDots;
    final boolean testOnly, light;

    LabelSpec(int w, int h, int copies, int density, int speed, int gap100, int shiftDots) {
        this(w, h, copies, density, speed, gap100, shiftDots, true, false);
    }

    static LabelSpec probe(int w, int h) {
        // No draft data, copy count or device-specific media overrides in a test job.
        return new LabelSpec(w, h, 1, 4, 1, 0, 0, true, true);
    }

    static LabelSpec target(int w, int h, int gap100) {
        return new LabelSpec(w, h, 1, 6, 1, gap100, 0, true, false);
    }

    LabelSpec(int w, int h, int copies, int density, int speed, int gap100, int shiftDots, boolean light) {
        this(w, h, copies, density, speed, gap100, shiftDots, light, false);
    }

    private LabelSpec(int w, int h, int copies, int density, int speed, int gap100, int shiftDots,
                      boolean light, boolean testOnly) {
        this.light = light;
        this.testOnly = testOnly;
        this.dotsWide = range(w, 30, 48) * 8;
        this.dotsHigh = range(h, 20, 60) * 8;
        this.copies = range(copies, 1, 20);
        this.darkness = Math.min(range(density, 1, 15), light ? 6 : 15) - 1;
        this.speed = range(speed, 1, 5) - 1;
        this.gap100 = range(gap100, 0, 1000);
        this.shiftDots = range(shiftDots, -24, 24);
    }

    private static int range(int value, int low, int high) {
        if (value < low || value > high) throw new IllegalArgumentException("参数不在 P1 范围内");
        return value;
    }

    boolean matches(int w, int h) { return w == dotsWide && h == dotsHigh; }

    boolean fitsPrinter(int dpi, int width) {
        // The SDK documents mm. Some devices report the native dot count instead.
        int maxDots = width > 96 ? width : width * 8;
        return (dpi == 0 || dpi == 203) && (width == 0 || dotsWide <= maxDots);
    }
}
