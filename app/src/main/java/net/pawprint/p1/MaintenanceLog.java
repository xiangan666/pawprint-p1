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
    private static final Pattern PRIVATE = Pattern.compile("(?i)(?:(?:https?|content|file)://|sk-|bearer\\s+|(?:api[-_]?key|authorization|password|token)\\s*[:=]\\s*)[^\\s]+|[\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,}");
    private final File directory;
    private final long start = System.nanoTime();
    private final SimpleDateFormat clock = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS Z", Locale.ROOT);
    private boolean writeFailed;

    MaintenanceLog(File dir) { directory = dir; }
    static String record(String name) {
        if (name != null && name.matches("root|upgrading|aiprefs|aichats|myparts")) return name;
        return "document";
    }

    // Never accept arbitrary strings from the WebView, including exception messages.
    static String event(String code, long number) {
        if (code == null || code.length() > 32) return null;
        String group;
        switch (code) {
            case "START_READY": case "UPGRADE_STEP": case "UPGRADE_ERROR": case "UPGRADE_ROLLBACK": case "ROLLBACK_ERROR": group="迁移";break;
            case "JS_ERROR": case "PROMISE_ERROR": case "TAB": case "SETTINGS": group="界面";break;
            case "SAVE": case "SAVE_ERROR": case "LOAD_ERROR": case "DRAFT": case "APPLY": case "PLAN_ERROR": case "UNDO": group="画布";break;
            case "CHAT_SAVE_ERROR": case "PREF_ERROR": case "CHAT_READ_ERROR": case "MEMORY": case "INPUT_ERROR": case "SYSTEM": group="AI";break;
            case "GAP_ERROR": case "CAL_ERROR": case "CAL_APPLY": case "GAP_APPLY": group="校准";break;
            case "WORKSPACE": case "AGENT_STEP": case "AGENT_ERROR": case "AGENT_STOP": group="Ubuntu";break;
            default: return null;
        }
        return "["+group+"] "+code+" #"+number;
    }

    static String outcome(String type, Object... fields) {
        if (!type.matches("aiDocument|aiPicture|aiExport|templateFile|artwork|gapPhoto|calibrationPhoto|result|error|aiConfig|aiReply|updates")) return null;
        long id=0;boolean failed="error".equals(type);
        for (int i=0; i+1<fields.length; i+=2) {
            Object key=fields[i], value=fields[i+1];
            if ("request".equals(key) && value instanceof Number) id=((Number)value).longValue();
            if ("error".equals(key)) failed|=Boolean.TRUE.equals(value) || (value instanceof String && !((String)value).isEmpty());
            if ("ok".equals(key)) failed|=Boolean.FALSE.equals(value);
        }
        String area=type.equals("updates")?"更新":type.equals("aiConfig")||type.equals("aiReply")?"AI":
                type.equals("result")||type.equals("error")?"设备":"文件";
        return "["+area+"] "+type+" #"+id+(failed?" ERROR":" OK");
    }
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
        String safe = UNIT.matcher(ADDRESS.matcher(PRIVATE.matcher(facts).replaceAll("[已隐藏]")).replaceAll("[地址已隐藏]")).replaceAll("[设备已隐藏]")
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
        String text = profile + "\n本机诊断日志 · 时间含时区 · +ms 为当次启动后的用时 · # 为操作编号或阶段值\n"
                + "导出于 " + new SimpleDateFormat("yyyy-MM-dd HH:mm:ss Z", Locale.ROOT).format(new Date()) + " · 最多保留约 384 KiB\n"
                + "ERROR/异常/失败：优先按时间和请求编号追溯。handedOff 仅表示已交给安装器。\n"
                + "不记录密钥、提示词、聊天正文、查询词、附件内容、终端命令及输出、设备地址。\n\n" + read();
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
