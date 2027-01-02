package net.pawprint.p1;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.util.JsonReader;
import android.util.JsonToken;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int ACCESS = 301, EXPORT = 302, EXPORT_LOG = 303, FIRST_PICKER = 304;
    private static final long MAX_JS_INTEGER = (1L << 53) - 1;
    static final String PREFERENCES = "pawprint";
    private static final String PROFILE = "爪印工坊 v1.6.1 · LPAPI 2.2.20261021 · Android API " + Build.VERSION.SDK_INT;
    private int nextPickerCode = FIRST_PICKER;
    private PhotoRequest pendingPhoto;
    private volatile ChatFile pendingChat;
    private AiPdf.PageChoice pdfChoice;
    private volatile TemplateRequest pendingTemplate;
    private volatile int pageGeneration;
    private static final String ORIGIN = "file:///android_asset/";
    private final ExecutorService fileWriter = Executors.newSingleThreadExecutor();
    private final ExecutorService templateIO = Executors.newSingleThreadExecutor();
    private final AppUpdates updates = new AppUpdates(this, this::send, this::log);
    private final AiBridge ai = new AiBridge(this, this::send, this::log);
    private final McpBridge mcp = new McpBridge(this, this::mcpStatus, this::prepareMcpCall);
    private Boolean aiConfigured;
    private ShelfFiles shelf;
    private WebView page;
    private P1Printer printer;
    private SharedPreferences storage;
    private MaintenanceLog history;
    private volatile boolean recording;
    private byte[] exportBytes;
    private volatile boolean destroyed, pageLoaded;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) nextPickerCode = state.getInt("nextPickerCode", FIRST_PICKER);
        storage = getSharedPreferences(PREFERENCES, MODE_PRIVATE);
        shelf = new ShelfFiles(new File(getFilesDir(), "shelf"));
        history = new MaintenanceLog(new File(getNoBackupFilesDir(), "maintenance"));
        recording = storage.getBoolean("recording", true);
        log("[启动] " + PROFILE);
        printer = new P1Printer(this, this::send, this::log);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(255, 250, 244));
        page = new WebView(this);
        frame.addView(page, -1, -1);
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            WindowInsetsController bars = getWindow().getInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (bars != null) bars.setSystemBarsAppearance(light, light);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets pad = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(pad.left, pad.top, pad.right, pad.bottom);
                return WindowInsets.CONSUMED;
            });
            frame.requestApplyInsets();
        }
        page.setBackgroundColor(Color.rgb(255, 250, 244));
        page.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false); // local packaged android_asset files are still available
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                // Local photo and print-preview data URLs only; never load a content URI in WebView.
                if (url.startsWith("data:image/jpeg;base64,") || url.startsWith("data:image/png;base64,")) return null;
                if (url.startsWith(ORIGIN) && !url.contains("..") && !url.contains("%")) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
                pageGeneration++;
                pageLoaded = false;
                mcp.reset();
                aiConfigured = null;
                updates.reset();
                ai.reset();
                pendingPhoto = null;
                resetChatFile();
                pendingTemplate = null;
            }
            @Override public void onPageFinished(WebView view, String url) { log("[启动] WebView 资源已载入 #" + pageGeneration); }
        });
        page.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                if (message.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR) {
                    String src = message.sourceId();
                    String file = src != null && src.startsWith(ORIGIN) && src.substring(ORIGIN.length()).matches("[a-z-]{2,32}\\.js")
                            ? src.substring(ORIGIN.length()) : "WebView";
                    log("[界面错误] " + file + ":" + message.lineNumber());
                }
                return true;
            }
        });
        page.addJavascriptInterface(new AppBridge(), "PawAndroid");
        page.loadUrl(ORIGIN + "index.html");
    }

    private final class AppBridge {
        @JavascriptInterface public void diagnostic(String code, long count) {
            String fact = MaintenanceLog.event(code, count);
            if (fact != null) log(fact);
        }
        @JavascriptInterface public int buildNumber() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; }
            catch (PackageManager.NameNotFoundException e) { return -1; }
        }
        @JavascriptInterface public int previousBuild() { return storage.getInt("configBuild", 0); }
        @JavascriptInterface public boolean hasPreviousData() {
            return storage.contains("studio") || storage.contains("recording") || storage.contains("lastTrace") || AiStore.exists(MainActivity.this);
        }
        private String vaultStage;
        @JavascriptInterface public boolean aiUpgradePending() { return storage.getBoolean(AiStore.PENDING, false); }
        @JavascriptInterface public String upgradeAi() {
            vaultStage = "invalid";
            if (previousBuild() >= buildNumber()) return vaultStage;
            try {
                vaultStage = AiStore.migrate(MainActivity.this) ? "ready" : "deferred";
                if ("deferred".equals(vaultStage)) log("[迁移] VAULT_DEFERRED");
            }
            catch (java.security.GeneralSecurityException | IOException | RuntimeException e) {
                log("[迁移] ERROR VAULT " + MaintenanceLog.fault(e));
            }
            return vaultStage;
        }
        @JavascriptInterface public boolean finishUpgrade() {
            // Called only after the new root and its dependent records have been verified.
            int target = buildNumber(), last = previousBuild();
            if (target <= last || "invalid".equals(vaultStage) || (vaultStage == null && (last > 0 || hasPreviousData()))) return false;
            String old = storage.getString("studio", null);
            boolean pending = aiUpgradePending();
            SharedPreferences.Editor next = storage.edit().remove("studio").putInt("configBuild", target);
            if ("deferred".equals(vaultStage)) next.putBoolean(AiStore.PENDING, true);
            else next.remove(AiStore.PENDING);
            vaultStage = null;
            if (next.commit()) {
                log("[迁移] COMMIT " + last + " → " + target);return true;
            }
            // SharedPreferences updates the memory cache even on a failed disk write.
            SharedPreferences.Editor rollback = storage.edit().putInt("configBuild", last).putString("studio", old);
            if (pending) rollback.putBoolean(AiStore.PENDING, true); else rollback.remove(AiStore.PENDING);
            rollback.commit();
            return false;
        }
        @JavascriptInterface public String read() { return previousBuild() < buildNumber() ? storage.getString("studio", "{}") : "{}"; }
        @JavascriptInterface public String lastTrace() { return storage.getString("lastTrace", ""); }
        @JavascriptInterface public String shelfGet(String key) {
            String value = shelf.get(key);
            if (value == null) log("[存储] ERROR READ " + MaintenanceLog.record(key));
            return value;
        }
        @JavascriptInterface public boolean shelfPut(String key, String json) {
            long begin = System.nanoTime();boolean ok = shelf.put(key, json);
            long ms = (System.nanoTime()-begin)/1000000;
            if (!ok || ms >= 200 || "upgrading".equals(key) || "aiprefs".equals(key))
                log("[存储] " + (ok ? "WRITE " : "ERROR WRITE ") + MaintenanceLog.record(key) + " " + ms + "ms");
            return ok;
        }
        @JavascriptInterface public boolean shelfRemove(String key) {
            if ("root".equals(key) && (previousBuild() >= buildNumber() || shelf.get("upgrading") == null || shelf.get("upgrading").isEmpty())) return false;
            return shelf.remove(key);
        }
        @JavascriptInterface public boolean mcpValid(double request) {
            return !destroyed && pageLoaded && mcp.valid(request);
        }
        @JavascriptInterface public boolean mcpAlive(String client) {
            return !destroyed && pageLoaded && mcp.alive(client);
        }
        @JavascriptInterface public boolean mcpForeground() {
            return !destroyed && pageLoaded && mcp.foreground();
        }
        @JavascriptInterface public boolean mcpReply(double request, String json) {
            return !destroyed && pageLoaded && mcp.reply(request, json);
        }
        @JavascriptInterface public void post(String json) {
            if (json == null || json.length() > 16 * 1024 * 1024) return;
            int generation = pageGeneration;
            boolean large = json.length() > 1100000;
            boolean maybeAsk = json.contains("\"aiAsk\"");
            if (large || maybeAsk) {
                // Parse large envelopes on WebView's bridge thread, never on the UI thread.
                boolean maybeExport = large && json.contains("\"exportTemplate\"");
                if (!maybeAsk && !maybeExport) return;
                try {
                    boolean askFits = maybeAsk && AiRelay.fits(json);
                    if (maybeAsk && !askFits) {
                        long id = oversizedAskId(json);
                        if (id != 0) runOnUiThread(() -> {
                            if (!destroyed && generation == pageGeneration) ai.ask(id, null);
                        });
                        if (id != 0 || !maybeExport) return;
                    }
                    JSONObject msg = new JSONObject(json);
                    if (askFits && "aiAsk".equals(msg.opt("action"))) {
                        long id = requestId(msg);
                        runOnUiThread(() -> {
                            if (!destroyed && generation == pageGeneration) ai.ask(id, msg);
                        });
                        return;
                    }
                    if (maybeExport && "exportTemplate".equals(msg.opt("action"))) {
                        runOnUiThread(() -> {
                            if (!destroyed && generation == pageGeneration) pickTemplate(msg, true);
                        });
                    }
                } catch (JSONException | StackOverflowError | OutOfMemoryError failure) { log("[界面] ERROR ENVELOPE " + MaintenanceLog.fault(failure));return; }
                if (large) return;
            }
            runOnUiThread(() -> { if (!destroyed && generation == pageGeneration) handle(json); });
        }
    }

    private void log(String facts) {
        if (!recording || destroyed) return;
        String line = history.line(facts);
        try { fileWriter.execute(() -> history.append(line)); }
        catch (java.util.concurrent.RejectedExecutionException closed) { /* Activity has stopped. */ }
    }

    private void showLogs() {
        fileWriter.execute(() -> {
            String text = history.read();
            runOnUiThread(() -> send("logs", "text", text, "enabled", recording));
        });
    }

    private void clearLogs() {
        if (printer.busy()) { send("notice", "message", "请等本次打印结束后再清空"); return; }
        storage.edit().remove("lastTrace").apply();
        send("trace", "text", "");
        fileWriter.execute(() -> {
            boolean ok = history.clear();
            runOnUiThread(() -> {
                if (destroyed) return;
                showLogs();
                send("notice", "message", ok ? "本机日志已清空" : "清空失败，请检查存储");
            });
        });
    }

    private void exportLogs() {
        String time = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new Date());
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("text/plain").putExtra(Intent.EXTRA_TITLE, "PawPrint-log-" + time + ".txt"), EXPORT_LOG);
    }

    private void send(String type, Object... fields) {
        if (destroyed) return;
        if ("aiConfig".equals(type)) {
            // 只复用本页已成功加载的配置状态，查询 MCP 状态不访问凭据或配置文件。
            Boolean configured = null;
            for (int i = 0; i + 1 < fields.length; i += 2) {
                if ("error".equals(fields[i]) && !"".equals(fields[i + 1])) { configured = null; break; }
                if ("configured".equals(fields[i]) && fields[i + 1] instanceof Boolean) configured = (Boolean) fields[i + 1];
            }
            aiConfigured = configured;
            if (pageLoaded) mcp.status(0);
        }
        String diagnostic = MaintenanceLog.outcome(type, fields);
        if (diagnostic != null) log(diagnostic);
        if ("trace".equals(type) && recording && !"".equals(fields[1])) {
            storage.edit().putString("lastTrace", (String) fields[1]).apply();
        }
        String script = eventScript(type, fields);
        if (script != null) page.evaluateJavascript(script, null);
    }

    private static String eventScript(String type, Object... fields) {
        JSONObject event = new JSONObject();
        try {
            event.put("type", type);
            for (int i = 0; i < fields.length; i += 2) event.put((String) fields[i], fields[i + 1]);
        } catch (JSONException e) { return null; }
        String safe = event.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        return "window.pawEvent && window.pawEvent(" + safe + ")";
    }

    private void mcpStatus(long request, boolean running, int port, boolean foreground, String error) {
        send("mcpStatus", "request", request, "running", running, "port", port, "foreground", foreground,
                "recording", recording, "aiConfigured", aiConfigured, "error", error);
    }

    private Runnable prepareMcpCall(long request, String client, String tool, String args) {
        int generation = pageGeneration;
        if (destroyed || !pageLoaded) return null;
        String script = eventScript("mcpCall", "request", request, "client", client, "tool", tool, "args", args);
        if (script == null) return null;
        return () -> {
            if (!destroyed && pageLoaded && generation == pageGeneration && mcp.valid(request))
                page.evaluateJavascript(script, null);
        };
    }

    private void handle(String json) {
        try {
            JSONObject msg = new JSONObject(json);
            String action = msg.getString("action");
            if (action.matches("pickCalibration|pickGap|pickArtwork|aiPicture|aiDocument|aiExport|importTemplate|exportTemplate|export"))
                log("[文件] BEGIN " + action + " #" + msg.optLong("request"));
            switch (msg.getString("action")) {
                case "scan": scan(true); break;
                case "stop": printer.stopScan(); break;
                case "connect": printer.connect(msg.getInt("id"), msg.getInt("search")); break;
                case "disconnect": printer.disconnect(); break;
                case "sync": pageLoaded = true;printer.state();mcp.status(0);break;
                case "battery": printer.battery(true); break;
                case "mcpStart": case "mcpStop": case "mcpRotate": case "mcpToken": case "mcpStatus":
                    mcp.handle(action, requestId(msg), msg.opt("tools"), pageLoaded); break;
                case "aiConfig": ai.config(requestId(msg), Boolean.TRUE.equals(msg.opt("edit"))); break;
                case "aiSelect": ai.select(requestId(msg), msg.getString("profile")); break;
                case "aiSource":
                    String url = msg.getString("url");
                    if (ai.foreground && AiSearch.safeLink(url)) {
                        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)); }
                        catch (RuntimeException failure) { send("notice", "message", "请复制链接后在浏览器中查看"); }
                    }
                    break;
                case "aiCancel": ai.cancel(requestId(msg)); break;
                case "aiPicture": pickPhoto(msg, "aiPicture"); break;
                case "aiDocument": chatFile(msg, false); break;
                case "aiExport": chatFile(msg, true); break;
                case "checkUpdates": updates.check(requestId(msg)); break;
                case "downloadUpdate": updates.download(requestId(msg), msg.optLong("check")); break;
                case "cancelUpdate": updates.cancel(requestId(msg)); break;
                case "installUpdate": updates.install(requestId(msg)); break;
                case "openRepo": visit(TagUpdates.REPO); break;
                case "openVersions":
                    visit(updates.releasePage());
                    break;
                case "logs": showLogs(); break;
                case "exportLogs": exportLogs(); break;
                case "clearLogs": clearLogs(); break;
                case "record":
                    recording = msg.getBoolean("enabled");
                    storage.edit().putBoolean("recording", recording).apply();
                    mcp.status(0);
                    if (recording) log("[记录恢复] " + PROFILE);
                    showLogs();
                    break;
                case "bluetooth": startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); break;
                case "location": startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); break;
                case "permissions": startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName()))); break;
                case "probe":
                    LabelSpec probe = LabelSpec.probe(msg.getInt("w"), msg.getInt("h"));
                    if (msg.has("job")) {
                        int job = printNumber(msg, "job", -32767, -1);
                        int session = printNumber(msg, "session", 1, Integer.MAX_VALUE);
                        int pageKey = printNumber(msg, "pageKey", 2, 65534);
                        int epoch = printNumber(msg, "epoch", 0, Integer.MAX_VALUE);
                        if (pageKey != -2 * job) throw new IllegalArgumentException("probe job");
                        printer.print(null, probe, job, session, pageKey, epoch);
                    } else printer.print(null, probe);
                    break;
                case "pickCalibration": pickPhoto(msg, "calibrationPhoto"); break;
                case "pickGap": pickPhoto(msg, "gapPhoto"); break;
                case "pickArtwork": pickPhoto(msg, "artwork"); break;
                case "importTemplate": pickTemplate(msg, false); break;
                case "exportTemplate": pickTemplate(msg, true); break;
                case "verificationPrint": case "calibrationPrint": output(msg); break;
                case "print": case "export": output(msg); break;
            }
        } catch (SecurityException e) {
            log("[权限异常] " + MaintenanceLog.fault(e));
            printer.reset("请在系统设置中允许蓝牙相关权限");
        } catch (JSONException e) {
            log("[参数错误] " + MaintenanceLog.fault(e));
            send("error", "message", "请检查标签尺寸、图片及打印设置");
        } catch (IllegalArgumentException e) {
            log("[参数异常] " + MaintenanceLog.fault(e));
            printer.reset("参数异常，请检查标签尺寸和打印设置");
        } catch (android.content.ActivityNotFoundException e) {
            exportBytes = null;
            send("error", "message", "手机缺少对应的系统应用");
        } catch (RuntimeException | LinkageError e) {
            log("[设备异常] " + MaintenanceLog.fault(e));
            printer.reset("设备服务异常，请检查蓝牙后重试");
        }
    }

    private void visit(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
        catch (RuntimeException e) { send("notice", "message", "请在浏览器中打开项目仓库"); }
    }

    private void scan(boolean request) {
        boolean nearby = Build.VERSION.SDK_INT >= 31;
        String[] required = nearby ? new String[]{ Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN }
                : new String[]{ Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION };
        for (String permission : required) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
                log("[权限] " + (nearby ? "附近设备" : "旧版定位") + (request ? " 请求授权" : " 未获授权"));
                if (request) requestPermissions(required, ACCESS);
                else send("error", "message", nearby ? "请允许「附近的设备」权限，再搜索 P1" : "此 Android 版本需要位置权限才能搜索蓝牙设备");
                return;
            }
        }
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        log("[蓝牙] 权限已授予，适配器" + (adapter == null ? "不可用" : adapter.isEnabled() ? "开启" : "关闭"));
        if (adapter == null) send("error", "message", "这台设备不支持蓝牙，可改为导出标签图片");
        else if (!adapter.isEnabled()) send("error", "message", "蓝牙未开启，请先开启手机蓝牙");
        else printer.scan(adapter);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == ACCESS && !destroyed) {
            try { scan(false); } catch (RuntimeException | LinkageError e) {
                log("[初始化异常] " + MaintenanceLog.fault(e));
                printer.reset("蓝牙初始化失败，请检查权限和蓝牙开关");
            }
        }
    }

    private static int printNumber(JSONObject msg, String key, int min, int max) {
        Object raw = msg.opt(key);
        if (!(raw instanceof Number)) throw new IllegalArgumentException("print id");
        int value = ((Number) raw).intValue();
        if (value < min || value > max || value != ((Number) raw).doubleValue()) throw new IllegalArgumentException("print id");
        return value;
    }

    private void output(JSONObject msg) throws JSONException {
        boolean verifying="verificationPrint".equals(msg.getString("action"));
        boolean calibrating=verifying || "calibrationPrint".equals(msg.getString("action"));
        LabelSpec spec = calibrating ? LabelSpec.target(msg.getInt("w"),msg.getInt("h"),msg.getInt("gap100")) :
                new LabelSpec(msg.getInt("w"), msg.getInt("h"), msg.getInt("copies"),
                msg.getInt("density"), msg.getInt("speed"), msg.getInt("gap100"), msg.getInt("shiftDots"),
                msg.optBoolean("light", true));
        byte[] data = Base64.decode(msg.getString("png"), Base64.DEFAULT);
        BitmapFactory.Options flags = new BitmapFactory.Options();
        flags.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, flags);
        if (!spec.matches(flags.outWidth, flags.outHeight) || !"image/png".equals(flags.outMimeType)) {
            throw new IllegalArgumentException("PNG size");
        }
        if ("export".equals(msg.getString("action"))) {
            if (exportBytes != null) return;
            String stem = msg.optString("filename", "P1").replaceAll("[^a-zA-Z0-9一-龥._-]", "_");
            exportBytes = data;
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/png").putExtra(Intent.EXTRA_TITLE, "标签-" + stem + ".png"), EXPORT);
            return;
        }
        Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length);
        if (bitmap == null) throw new IllegalArgumentException("PNG");
        bitmap.setDensity(Bitmap.DENSITY_NONE);
        if (calibrating) {
            String kind = msg.getString("kind");
            int job = printNumber(msg, "job", 1, Integer.MAX_VALUE);
            int session = printNumber(msg, "session", 1, Integer.MAX_VALUE);
            if (!(verifying ? "V".equals(kind) : "A".equals(kind) || "B".equals(kind)))
                throw new IllegalArgumentException("target");
            log(verifying ? "[位置校准] 居中验证 1 张，SDK 偏移为零" : "[位置校准] " + kind + " 样张 1 张，无旧补偿");
            if (msg.has("epoch")) printer.print(bitmap, spec, job, session, 0, printNumber(msg, "epoch", 0, Integer.MAX_VALUE));
            else printer.print(bitmap, spec, job, session);
            return;
        }
        if (msg.optBoolean("corrected")) log("[位置校准] 已应用，点阵补偿 X="+
                msg.optInt("calX")+" Y="+msg.optInt("calY")+"，SDK 偏移为零");
        int job = msg.getInt("job");
        if (job > 0) throw new IllegalArgumentException("label job");
        printer.print(bitmap, spec, job, msg.getInt("session"), msg.getInt("pageKey"), msg.getInt("epoch"));
    }

    // Both pickers share Android's result-code space, not their JS request counters.
    private int pickerCode() {
        int code;
        do {
            code = nextPickerCode;
            nextPickerCode = code == 0xffff ? FIRST_PICKER : code + 1;
        } while ((pendingPhoto != null && pendingPhoto.code == code) ||
                (pendingChat != null && pendingChat.code == code) ||
                (pendingTemplate != null && pendingTemplate.code == code));
        return code;
    }

    private static long requestId(JSONObject msg) {
        Object raw = msg.opt("request");
        if (!(raw instanceof Number)) return 0;
        long id = ((Number) raw).longValue();
        return id > 0 && id <= MAX_JS_INTEGER && id == ((Number) raw).doubleValue() ? id : 0;
    }

    // Read only the routing fields, not a tree containing all of the over-limit image data.
    private static long oversizedAskId(String json) {
        try (JsonReader reader = new JsonReader(new StringReader(json))) {
            reader.beginObject();
            boolean ask = false;
            long id = 0;
            while (reader.hasNext()) {
                String name = reader.nextName();
                if ("action".equals(name)) {
                    if (!"aiAsk".equals(reader.nextString())) return 0;
                    ask = true;
                } else if ("request".equals(name) && reader.peek() == JsonToken.NUMBER) {
                    id = reader.nextLong();
                } else reader.skipValue();
                if (ask && id > 0 && id <= MAX_JS_INTEGER) return id;
            }
        } catch (IOException | RuntimeException ignored) { }
        return 0;
    }

    private static final class TemplateRequest {
        final int code;
        final long id;
        final boolean exporting;
        boolean waiting;
        String filename = "";
        ByteBuffer bytes;

        TemplateRequest(int code, long id, boolean exporting) {
            this.code = code;
            this.id = id;
            this.exporting = exporting;
        }
    }

    private void pickTemplate(JSONObject msg, boolean exporting) {
        long id = requestId(msg);
        if (id == 0) return;
        if (pendingTemplate != null) {
            if (pendingTemplate.id != id) send("templateFile", "request", id, "content", "", "error", "请等待上次模板操作完成");
            return;
        }
        TemplateRequest request = new TemplateRequest(pickerCode(), id, exporting);
        pendingTemplate = request;
        if (!exporting) {
            launchTemplate(request, null);
            return;
        }
        templateIO.execute(() -> {
            if (pendingTemplate != request) return;
            try {
                Object text = msg.opt("content");
                if (!(text instanceof String)) throw new IOException();
                request.bytes = TemplateFile.encode((String) text);
                String title = TemplateFile.title(msg.optString("name", ""));
                runOnUiThread(() -> launchTemplate(request, title));
            } catch (TemplateFile.TooLarge e) {
                replyTemplate(request, "", "模板文件超过 12 MiB，请分批导出", null);
            } catch (IOException | RuntimeException | OutOfMemoryError e) {
                replyTemplate(request, "", "无法生成 UTF-8 模板文件，请检查模板或分批导出", null);
            }
        });
    }

    private void launchTemplate(TemplateRequest request, String title) {
        if (pendingTemplate != request) return;
        try {
            Intent picker = new Intent(request.exporting ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            if (request.exporting) {
                picker.setType("application/json").putExtra(Intent.EXTRA_TITLE, title)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            } else {
                picker.setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/json", "text/plain", "application/octet-stream"})
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            request.waiting = true;
            startActivityForResult(picker, request.code);
        } catch (RuntimeException e) {
            replyTemplate(request, "", "无法打开模板文件选择器，请检查系统文件应用", null);
        }
    }

    // Display locally in the import review only; never pass document URIs to JS.
    private String displayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null) {
                    name = name.replaceAll("[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069/\\\\]", "_").trim();
                    return name.length() > 100 ? name.substring(0, 79) + "…" + name.substring(name.length() - 20) : name;
                }
            }
        } catch (RuntimeException ignored) { /* use the selection ordinal */ }
        return "";
    }

    private void transferTemplate(TemplateRequest request, Intent data, int index) {
        if (pendingTemplate != request) return;
        ClipData clip = data.getClipData();
        int count = clip == null ? 0 : clip.getItemCount();
        Runnable next = !request.exporting && index + 1 < count ? () -> transferTemplate(request, data, index + 1) : null;
        templateIO.execute(() -> {
            if (pendingTemplate != request) return;
            request.filename = "";
            try {
                Uri uri = !request.exporting && count > 0 ? clip.getItemAt(index).getUri() : data.getData();
                if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) throw new IOException();
                String text = "";
                if (request.exporting) {
                    if (count > 1) throw new IOException();
                    try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        if (out == null) throw new IOException();
                        out.write(request.bytes.array(), 0, request.bytes.remaining());
                    }
                } else {
                    request.filename = displayName(uri);
                    try (InputStream in = getContentResolver().openInputStream(uri)) { text = TemplateFile.read(in); }
                }
                replyTemplate(request, text, "", next);
            } catch (TemplateFile.TooLarge e) {
                replyTemplate(request, "", "单个模板文件不能超过 12 MiB", next);
            } catch (CharacterCodingException e) {
                replyTemplate(request, "", "模板文件不是有效的 UTF-8 文本", next);
            } catch (IOException | RuntimeException | OutOfMemoryError e) {
                replyTemplate(request, "", request.exporting ? "模板写入失败，请选择其他位置" : "模板读取失败，请检查本地文件", next);
            }
        });
    }

    private void replyTemplate(TemplateRequest request, String content, String error, Runnable next) {
        if (pendingTemplate != request) return;
        String script = next == null
                ? eventScript("templateFile", "request", request.id, "content", content, "error", error, "name", request.filename)
                : eventScript("templateFile", "request", request.id, "content", content, "error", error, "name", request.filename, "more", true);
        runOnUiThread(() -> {
            if (pendingTemplate != request || destroyed) return;
            if (next == null) pendingTemplate = null;
            // Backpressure: don't read the next file until this JS event has run.
            page.evaluateJavascript(script, next == null ? null : ignored -> next.run());
        });
    }

    // Separate from template imports. Only the system picker can supply a URI.
    private static final class ChatFile {
        final long id;
        final int code;
        final String text, event;
        boolean started;
        ChatFile(long id, int code, String text) {
            this.id = id; this.code = code; this.text = text;
            event = text == null ? "aiDocument" : "aiExport";
        }
    }

    private void chatFile(JSONObject msg, boolean writing) {
        long id = requestId(msg);
        if (id == 0) return;
        String text = writing ? msg.optString("text", "") : null;
        if (pendingChat != null || (writing && (text.isEmpty() || text.length() > 500000))) {
            send(writing ? "aiExport" : "aiDocument", "request", id, "error",
                    pendingChat != null ? "上一个文件还在处理" : "请分段复制较长的对话");
            return;
        }
        ChatFile job = pendingChat = new ChatFile(id, pickerCode(), text);
        try {
            Intent pick = new Intent(writing ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            if (writing) pick.setType("text/markdown").putExtra(Intent.EXTRA_TITLE,"PawPrint-" + id + ".md")
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            // Providers may label CSV, Markdown or Office files as binary. Validate content locally.
            else pick.setType("*/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(pick, job.code);
        } catch (RuntimeException e) { chatFileReply(job, "", "", "打不开系统文件选择器"); }
    }

    private void chatFileReply(ChatFile job, String name, String text, String error) {
        chatFileReply(job, name, text, "", error);
    }

    private void chatFileReply(ChatFile job, String name, String text, String jpeg, String error) {
        runOnUiThread(() -> {
            if (pendingChat != job || destroyed) return;
            resetChatFile();
            send(job.event, "request", job.id, "name", name, "text", text, "jpeg", jpeg, "error", error);
        });
    }

    private void resetChatFile() {
        pendingChat = null;
        if (pdfChoice != null) { pdfChoice.close(); pdfChoice = null; }
    }

    private void choosePdfPage(ChatFile job, String name, AiPdf pdf) {
        if (destroyed || isFinishing() || pendingChat != job) { pdf.close(); return; }
        try {
            pdfChoice = pdf.choose(this, index -> {
                if (job != pendingChat) { pdf.close(); return; }
                pdfChoice = null;
                if (index < 0) {
                    pdf.close();
                    chatFileReply(job, "", "", "已取消 PDF 选页");
                    return;
                }
                templateIO.execute(() -> {
                    try (AiPdf chosen = pdf) {
                        if (job == pendingChat) chatFileReply(job, name + " · 第 " + (index + 1) + " 页", "", chosen.jpeg(index), "");
                    } catch (IOException | RuntimeException | OutOfMemoryError e) {
                        chatFileReply(job, "", "", "PDF 页图生成失败，请换一页或改用截图");
                    }
                });
            });
        } catch (RuntimeException e) {
            pdf.close();
            chatFileReply(job, "", "", "无法打开 PDF 选页，请重新选择");
        }
    }

    private void transferChat(ChatFile job, Uri uri) {
        if (pendingChat != job) return;
        try {
            if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) throw new IOException();
            if (job.text != null) {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException();
                    out.write(job.text.getBytes(StandardCharsets.UTF_8));
                }
                chatFileReply(job, "", "", "");
                return;
            }
            String name = displayName(uri);
            InputStream source = getContentResolver().openInputStream(uri);
            if (source == null) throw new IOException();
            try (BufferedInputStream in = new BufferedInputStream(source)) {
                if (job != pendingChat) return;
                if (AiPdf.matches(in)) {
                    try {
                        AiPdf pdf = new AiPdf(getCacheDir(), in);
                        runOnUiThread(() -> choosePdfPage(job, name.isEmpty() ? "PDF" : name, pdf));
                    } catch (IOException | RuntimeException e) {
                        chatFileReply(job, "", "", "无法打开 PDF，请确认未加密、文件完整且不超过 16 MiB");
                    }
                } else chatFileReply(job, name, AiDocument.read(name, in), "");
            }
        } catch (AiDocument.Failure invalid) {
            chatFileReply(job, "", "", invalid.getMessage());
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            chatFileReply(job, "", "", job.text == null ? "无法读取附件，请检查文件和存储空间" : "对话保存失败，请检查存储空间");
        }
    }

    private static final class PhotoRequest {
        final int code;
        final long id;
        final String event;
        final boolean artwork;
        boolean decoding;

        PhotoRequest(int code, long id, String event) {
            this.code = code;
            this.id = id;
            this.event = event;
            this.artwork = "artwork".equals(event) || "aiPicture".equals(event);
        }
    }

    private void pickPhoto(JSONObject msg, String event) {
        long id = requestId(msg);
        if (id == 0) return;
        if (pendingPhoto != null) {
            if (pendingPhoto.id == id && pendingPhoto.event.equals(event)) return;
            send(event, "request", id, "jpeg", "", "error", "上一张图片还在处理，请稍后再选");
            return;
        }
        PhotoRequest request = new PhotoRequest(pickerCode(), id, event);
        pendingPhoto = request;
        try {
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
                    .putExtra(Intent.EXTRA_LOCAL_ONLY, true).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), request.code);
        } catch (RuntimeException error) {
            replyPhoto(request, "", "无法打开选图器，请检查系统文件应用");
        }
    }

    private void replyPhoto(PhotoRequest request, String jpeg, String error) {
        // Serialize the large JPEG event on the decoder thread, not in the WebView callback.
        String script = eventScript(request.event, "request", request.id, "jpeg", jpeg, "error", error);
        runOnUiThread(() -> {
            if (destroyed || pendingPhoto != request) return;
            pendingPhoto = null;
            if (script != null) page.evaluateJavascript(script, null);
        });
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == AppUpdates.SOURCES) { updates.permissionReturned(); return; }
        ChatFile chat = pendingChat;
        if (chat != null && chat.code == code) {
            if (destroyed || chat.started) return;
            chat.started = true;
            Uri file = data == null ? null : data.getData();
            if (result != RESULT_OK || file == null) chatFileReply(chat, "", "", "已取消文件选择");
            else templateIO.execute(() -> transferChat(chat, file));
            return;
        }
        TemplateRequest template = pendingTemplate;
        if (template != null && code == template.code) {
            if (destroyed || !template.waiting) return;
            template.waiting = false;
            if (result != RESULT_OK || data == null) {
                replyTemplate(template, "", template.exporting ? "已取消模板导出" : "已取消模板导入", null);
            } else transferTemplate(template, data, 0);
            return;
        }
        PhotoRequest request = pendingPhoto;
        if (request != null && code == request.code) {
            if (destroyed || request.decoding) return;
            Uri uri = data == null ? null : data.getData();
            if (result != RESULT_OK || uri == null) {
                replyPhoto(request, "", request.artwork ? "已取消选图，画布未改变" : "已取消选图，设置未改变");
                return;
            }
            request.decoding = true;
            fileWriter.execute(() -> {
                try {
                    String jpeg = CalibrationPhoto.decode(getContentResolver(), uri, request.artwork);
                    replyPhoto(request, jpeg, "");
                } catch (Exception | OutOfMemoryError ex) {
                    replyPhoto(request, "", request.artwork ? "图片读取失败，请改用本地 JPEG 或 PNG" :
                            "照片读取失败，请改用清晰的本地 JPEG 或 PNG");
                }
            });
            return;
        }
        if (code != EXPORT && code != EXPORT_LOG) return;
        if (code == EXPORT_LOG) {
            if (result != RESULT_OK || data == null || data.getData() == null) return;
            Uri destination = data.getData();
            fileWriter.execute(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(destination, "wt")) {
                    if (out == null) throw new java.io.IOException();
                    history.writeReport(out, PROFILE);
                } catch (Exception e) {
                    runOnUiThread(() -> send("notice", "message", "日志写入失败，请选择其他位置"));
                    return;
                }
                runOnUiThread(() -> send("notice", "message", "诊断日志已保存为 TXT"));
            });
            return;
        }
        byte[] bytes = exportBytes;
        exportBytes = null;
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        if (bytes == null) { send("error", "message", "导出被系统中断，请重试"); return; }
        fileWriter.execute(() -> {
            try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
                if (out == null) throw new java.io.IOException();
                out.write(bytes);
            } catch (Exception error) {
                runOnUiThread(() -> send("error", "message", "未能写入图片，请选择其他位置"));
                return;
            }
            runOnUiThread(() -> send("notice", "message", "标签图片已保存"));
        });
    }

    @Override protected void onResume() {
        super.onResume();
        log("[应用] 前台");
        updates.foreground = true;
        ai.foreground = true;
        mcp.foreground(true);
        printer.foreground(true);
        if (pageLoaded) handle("{\"action\":\"sync\"}");
    }

    @Override protected void onPause() {
        log("[应用] 后台");
        updates.foreground = false;
        ai.foreground = false;
        mcp.foreground(false);
        printer.foreground(false);
        if (pageLoaded) mcp.status(0);
        super.onPause();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        // Never restore a picker request into a new WebView or reuse its pending result code.
        state.putInt("nextPickerCode", nextPickerCode);
    }

    @Override public void onBackPressed() {
        page.evaluateJavascript("window.pawBack ? window.pawBack() : false", handled -> {
            if (!destroyed && !"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override protected void onDestroy() {
        log("[结束] 关闭应用会话，打印任务在途=" + printer.busy());
        destroyed = true;
        mcp.close();
        pendingPhoto = null;
        resetChatFile();
        pendingTemplate = null;
        templateIO.shutdown();
        updates.close();
        ai.close();
        printer.dispose();
        fileWriter.shutdown();
        page.removeJavascriptInterface("PawAndroid");
        ((FrameLayout)page.getParent()).removeView(page);
        page.destroy();
        super.onDestroy();
    }
}
