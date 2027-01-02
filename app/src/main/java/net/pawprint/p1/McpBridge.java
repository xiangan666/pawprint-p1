package net.pawprint.p1;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Toast;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 启停、令牌展示由前台页面管理。暂停只收起令牌，不中断非打印的本机工具。 */
final class McpBridge {
    interface Status { void send(long request, boolean running, int port, boolean foreground, String error); }
    interface Page { Runnable prepare(long request, String client, String tool, String arguments); }

    private static final int PORT = 19281;
    private static final String UNAVAILABLE = "{\"ok\":false,\"error\":\"页面已失效或未及时应答，请回到手机核对结果，勿重复提交\"}";
    private final Activity activity;
    private final Status status;
    private final Page page;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService lifecycle = Executors.newSingleThreadExecutor();
    private volatile boolean foreground;
    private volatile Run active;
    private AlertDialog dialog;

    McpBridge(Activity activity, Status status, Page page) {
        this.activity = activity;
        this.status = status;
        this.page = page;
    }

    private final class Run implements McpServer.Handler {
        final String tools;
        volatile McpServer server;
        final McpCalls calls = new McpCalls(id -> server != null && server.alive(id));

        Run(String tools) { this.tools = tools; }
        boolean running() { return server != null && !server.token().isEmpty(); }

        @Override public String call(McpServer.Call call, String name, String arguments) throws InterruptedException {
            if (active != this) return UNAVAILABLE;
            // elapsedRealtime 计入手机深度休眠，解锁后也不能补执行已过期的修改。
            long until = SystemClock.elapsedRealtime() + call.remainingMillis();
            McpCalls.Ticket ticket = calls.open(call.session(), () -> active == this && call.valid()
                    && SystemClock.elapsedRealtime() < until);
            if (ticket == null) return UNAVAILABLE;
            Runnable delivery = null;
            try {
                // 大参数在工作线程转义，主线程只负责代次检查和投递。
                Runnable event = page.prepare(ticket.request, ticket.client, name, arguments);
                if (event == null || !calls.valid(ticket.request)) return UNAVAILABLE;
                delivery = () -> {
                    try { event.run(); }
                    catch (RuntimeException unavailable) { calls.reply(ticket.request, UNAVAILABLE); }
                };
                if (!main.post(delivery)) return UNAVAILABLE;
                String result = calls.await(ticket, call.remainingMillis());
                return result != null && active == this ? result : UNAVAILABLE;
            } finally {
                if (delivery != null) main.removeCallbacks(delivery);
                calls.discard(ticket);
            }
        }
    }

    boolean valid(double request) {
        Run current = active;
        return current != null && current.calls.valid(request) && current == active;
    }

    boolean alive(String client) {
        Run current = active;
        return current != null && current.calls.alive(client) && active == current;
    }

    boolean reply(double request, String json) {
        Run current = active;
        return current != null && current.calls.reply(request, json) && current == active;
    }

    boolean foreground() { return foreground; }

    void foreground(boolean value) {
        foreground = value;
        if (!value) dismiss();
    }

    void status(long request) { report(request, ""); }

    private void report(long request, String error) {
        status.send(request, active != null && active.running(), PORT, foreground, error);
    }

    void handle(String action, long request, Object tools, boolean ready) {
        if (request <= 0) return;
        if (action.equals("mcpStatus")) { status(request); return; }
        if (action.equals("mcpStop")) { reset(); status(request); return; }
        if (!foreground || !ready || activity.isFinishing()) {
            report(request, "请在应用前台完成本机服务设置");
            return;
        }
        if (action.equals("mcpToken") || action.equals("mcpRotate")) {
            if (active == null || !active.running()) { report(request, "请先开启本机服务"); return; }
            if (action.equals("mcpToken")) { showToken(request, active); return; }
            tools = active.tools;
            reset();
        } else if (!action.equals("mcpStart")) return;
        if (active != null) {
            if (active.running()) { status(request); return; }
            if (active.server == null) { report(request, "正在开启服务，请稍候"); return; }
            reset();
        }
        if (!(tools instanceof String) || ((String) tools).length() > 100 * 1024) {
            report(request, "工具清单无效或过大，请重新打开应用");
            return;
        }
        Run next = active = new Run((String) tools);
        lifecycle.execute(() -> {
            if (active != next) return;
            try { next.server = new McpServer(PORT, next.tools, next); }
            catch (IOException | RuntimeException failed) {
                main.post(() -> {
                    if (active != next) return;
                    reset();
                    report(request, "开启失败，请检查工具清单或端口 19281 是否已被占用");
                });
                return;
            }
            main.post(() -> { if (active == next) status(request); });
        });
    }

    void reset() {
        Run old = active;
        active = null;
        if (old != null) {
            // 先同步撤销页面许可。关闭和下一次绑定串行执行，覆盖绑定过程中停止的情况。
            old.calls.close();
            lifecycle.execute(() -> { if (old.server != null) old.server.close(); });
        }
        main.removeCallbacksAndMessages(null);
        dismiss();
    }

    void close() {
        foreground = false;
        reset();
        lifecycle.shutdown();
    }

    private void dismiss() {
        AlertDialog old = dialog;
        dialog = null;
        if (old != null) old.dismiss();
    }

    private void showToken(long request, Run current) {
        if (dialog != null) { report(request, "连接信息已打开"); return; }
        try {
            AlertDialog next = new AlertDialog.Builder(activity).setTitle("本机 MCP 连接")
                    .setMessage("Streamable HTTP\nhttp://127.0.0.1:" + PORT + "/mcp\n\nBearer 令牌\n" + current.server.token()
                            + "\n\n令牌允许访问本机作品。仅粘贴到可信客户端，勿发给模型或其他人。更换授权或停止服务后失效。")
                    .setPositiveButton("复制令牌", (d, which) -> {
                        if (dialog == d && active == current && foreground && current.running()) copyToken(current.server.token());
                    }).setNegativeButton("关闭", null).create();
            Window window = next.getWindow();
            if (window == null) { report(request, "无法安全显示连接信息"); return; }
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            View decor = window.getDecorView();
            decor.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            decor.setSaveEnabled(false);
            decor.setFilterTouchesWhenObscured(true);
            next.setOnDismissListener(d -> { if (dialog == d) dialog = null; });
            dialog = next;
            next.show();
        } catch (RuntimeException unavailable) {
            dismiss();
            report(request, "无法安全显示连接信息，请回到应用后再试");
            return;
        }
        status(request);
    }

    private void copyToken(String token) {
        if (token.isEmpty()) return;
        String note;
        try {
            ClipData clip = ClipData.newPlainText("本机 MCP 令牌", token);
            PersistableBundle options = new PersistableBundle();
            options.putBoolean("android.content.extra.IS_SENSITIVE", true);
            clip.getDescription().setExtras(options);
            activity.getSystemService(ClipboardManager.class).setPrimaryClip(clip);
            note = "令牌已复制，请仅粘贴到可信客户端";
        } catch (RuntimeException blocked) { note = "无法复制，请检查系统剪贴板设置"; }
        Toast.makeText(activity, note, Toast.LENGTH_SHORT).show();
    }
}
