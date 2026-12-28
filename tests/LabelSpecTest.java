package net.pawprint.p1;

public final class LabelSpecTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    private static void invalid(Runnable task) {
        try { task.run(); } catch (IllegalArgumentException expected) { return; }
        throw new AssertionError("Expected invalid request");
    }

    public static void main(String[] args) {
        LabelSpec normal = new LabelSpec(48, 30, 1, 15, 1, 300, 0);
        check(normal.matches(384, 240) && !normal.matches(385, 240));
        check(normal.darkness == 5 && normal.speed == 0 && normal.gap100 == 300 && normal.light);
        check(new LabelSpec(48,30,1,15,1,300,0,false).darkness == 14);
        LabelSpec recommended = new LabelSpec(48,30,1,8,1,300,0,false);
        check(!recommended.light && recommended.darkness == 7 && recommended.speed == 0);
        LabelSpec test = LabelSpec.probe(40, 30);
        check(test.testOnly && test.darkness == 3 && test.copies == 1 && test.speed == 0 && test.shiftDots == 0);
        check(test.matches(320,240));
        LabelSpec calibration = LabelSpec.target(48,30,250);
        check(!calibration.testOnly && calibration.matches(384,240) && calibration.light);
        check(calibration.darkness == 5 && calibration.speed == 0 && calibration.shiftDots == 0);
        check(calibration.gap100 == 250 && calibration.copies == 1);
        invalid(() -> LabelSpec.target(48,30,-1));
        invalid(() -> LabelSpec.target(50,30,300));
        check(normal.fitsPrinter(203, 48) && normal.fitsPrinter(203, 384));
        check(!normal.fitsPrinter(300, 48) && !normal.fitsPrinter(203, 320));
        LabelSpec tiny = new LabelSpec(30, 20, 20, 1, 5, 50, -24);
        check(tiny.matches(240, 160) && tiny.speed == 4 && tiny.darkness == 0 && tiny.shiftDots == -24);
        invalid(() -> new LabelSpec(49,30,1,1,1,300,0));
        invalid(() -> new LabelSpec(48,61,1,1,1,300,0));
        invalid(() -> new LabelSpec(48,30,21,1,1,300,0));
        invalid(() -> new LabelSpec(48,30,1,16,1,300,0));
        invalid(() -> new LabelSpec(48,30,1,1,0,300,0));
        invalid(() -> new LabelSpec(48,30,1,1,1,1100,0));
        invalid(() -> new LabelSpec(48,30,1,1,1,300,25));
        System.out.println("P1 native size, capability, parameters and limits: OK");
    }
}
