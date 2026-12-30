package net.pawprint.p1;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;

public final class MaintenanceLogTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        File folder = new File(args[0], "test-history");
        MaintenanceLog first = new MaintenanceLog(folder);
        first.append(first.line("搜索 P1-12345678 AA:BB:CC:DD:EE:FF\n断开"));
        first.append(first.line(MaintenanceLog.fault(new RuntimeException("asset-secret"))));
        String text = new MaintenanceLog(folder).read();
        check(text.contains("断开") && text.contains("RuntimeException"));
        check(!text.contains("12345678") && !text.contains("AA:BB") && !text.contains("asset-secret"));
        String masked=first.line("Bearer hidden123 sk-notreal https://example.org/?a=private token=tokenvalue test@example.org");
        check(!masked.matches("(?s).*(hidden123|notreal|example|tokenvalue|private).*"));
        check(MaintenanceLog.event("cat secret", 42)==null && MaintenanceLog.event("UPGRADE_ERROR", 25).contains("#25"));
        check(MaintenanceLog.record("SecretFile").equals("document"));
        check(MaintenanceLog.outcome("aiReply", "content", "hidden", "error", "secret", "request", 8).equals("[AI] aiReply #8 ERROR"));
        check(MaintenanceLog.outcome("aiDelta", "content", "secret")==null);
        check(MaintenanceLog.version("1.0.20250101").equals("1.0.20250101"));
        check(MaintenanceLog.version("P1-12345678").equals("未知"));
        for (int i=0; i<5400; i++) first.append(first.line("[SDK 回执] StartCopy · 连接、提交、传输结束 测试事件 #"+i));
        first.append(first.line("[SDK 失败码] VolTooLow"));
        MaintenanceLog second = new MaintenanceLog(folder);
        String retained=second.read();
        check(folder.listFiles().length == 3 && retained.getBytes(StandardCharsets.UTF_8).length <= 3*MaintenanceLog.LIMIT);
        check(!retained.contains("RuntimeException") && retained.contains("VolTooLow"));
        check(retained.indexOf("#5399") < retained.indexOf("VolTooLow"));
        check(MaintenanceLog.tail(retained).length()<16100 && MaintenanceLog.tail(retained).contains("#5399"));
        File exported = new File(args[0], "print-report.txt");
        try (FileOutputStream stream = new FileOutputStream(exported)) {
            second.writeReport(stream, "爪印工坊测试");
        }
        check(second.clear() && first.read().isEmpty());
        String report = new String(Files.readAllBytes(exported.toPath()), StandardCharsets.UTF_8);
        check(report.startsWith("爪印工坊测试") && report.endsWith(retained));
        System.out.println("Maintenance log: UTF-8, redaction, restart, rotation, tail, TXT export and clear: OK");
    }
}
