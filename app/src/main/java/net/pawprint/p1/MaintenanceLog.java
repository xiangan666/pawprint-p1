package net.pawprint.p1;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Pattern;

/** Private UTF-8 ring. Callers pass only allowlisted diagnostic facts, never raw requests. */
final class MaintenanceLog {
    static final int LIMIT = 128 * 1024;
    private static final int PARTS = 3;
    private static final Object LOCK = new Object();
    private static final Pattern ADDRESS = Pattern.compile("(?i)(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}");
    private static final Pattern UNIT = Pattern.compile("(?i)P1[-_ ]+[a-z0-9]{5,}");
    private final File directory;
    private final long start = System.nanoTime();
    private final SimpleDateFormat clock = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS Z", Locale.ROOT);
    private boolean writeFailed;

    MaintenanceLog(File dir) { directory = dir; }
    private File file(int part) { return new File(directory, "events-" + part + ".txt"); }

    static String version(String text) {
        return text != null && text.matches("[0-9]{1,4}(?:\\.[0-9]{1,8}){1,4}") ? text : "未知";
    }

    static String fault(Throwable problem) {
        // Never include exception messages: Android Bluetooth errors can contain a MAC.
        StringBuilder summary = new StringBuilder(problem.getClass().getSimpleName());
        int remaining = 5;
        for (StackTraceElement frame : problem.getStackTrace()) {
            String name = frame.getClassName();
            if (name.startsWith("net.pawprint.p1.") || name.startsWith("com.dothantech.")) {
                summary.append(" > ").append(name).append('.').append(frame.getMethodName())
                        .append(':').append(frame.getLineNumber());
                if (--remaining == 0) break;
            }
        }
        return summary.toString();
    }

    String line(String facts) {
        String safe = UNIT.matcher(ADDRESS.matcher(facts).replaceAll("[地址已隐藏]")).replaceAll("[设备已隐藏]")
                .replaceAll("[\\p{Cntrl}]+", " ");
        String stamp;
        synchronized (clock) { stamp = clock.format(new Date()); }
        return stamp + "  +" + ((System.nanoTime()-start)/1000000L) + "ms  " +
                safe.substring(0, Math.min(safe.length(), 850)) + "\n";
    }

    void append(String entry) {
        synchronized (LOCK) {
            try {
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException();
                byte[] bytes = entry.getBytes(StandardCharsets.UTF_8);
                if (file(0).length() + bytes.length > LIMIT) {
                    File oldest = file(PARTS-1);
                    if (oldest.exists() && !oldest.delete()) throw new IOException();
                    for (int i=PARTS-2; i>=0; i--) {
                        File part = file(i);
                        if (part.exists() && !part.renameTo(file(i+1))) throw new IOException();
                    }
                }
                try (FileOutputStream out = new FileOutputStream(file(0),true)) { out.write(bytes); }
            } catch (IOException | SecurityException failure) { writeFailed = true; }
        }
    }

    String read() {
        synchronized (LOCK) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int i=PARTS-1; i>=0; i--) {
                if (!file(i).isFile()) continue;
                try (FileInputStream input = new FileInputStream(file(i))) {
                    int n;
                    while ((n=input.read(buf))!=-1) all.write(buf,0,n);
                } catch (IOException | SecurityException e) { writeFailed = true; }
            }
            return new String(all.toByteArray(), StandardCharsets.UTF_8) +
                    (writeFailed ? "\n注意：本机日志读写异常，部分记录可能缺失。\n" : "");
        }
    }

    static String tail(String detail) {
        if (detail.length()<=16000) return detail;
        return "… 更早的记录请导出 TXT 查看 …\n" + detail.substring(detail.indexOf('\n',detail.length()-16000)+1);
    }

    void writeReport(OutputStream out, String profile) throws IOException {
        String text = profile + "\n本机打印日志 · 时间含时区 · +ms 为本次应用会话用时\n"
                + "蓝牙断开不等于已判明设备关机原因。未记录标签内容及设备标识。\n\n" + read();
        out.write(text.getBytes(StandardCharsets.UTF_8));
    }

    boolean clear() {
        synchronized (LOCK) {
            try {
                for (int i=0; i<PARTS; i++) if (file(i).exists() && !file(i).delete()) return false;
                writeFailed = false;
                return true;
            } catch (SecurityException e) { return false; }
        }
    }
}
