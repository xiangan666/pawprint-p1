package net.pawprint.p1;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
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
import java.io.File;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int ACCESS = 301, EXPORT = 302, EXPORT_LOG = 303, PHOTO = 304;
    private static final String PROFILE = "爪印工坊 v1.0.5 · LPAPI 2.2.20261021 · Android API " + Build.VERSION.SDK_INT;
    private int photoRequest = -1;
    private static final String ORIGIN = "file:///android_asset/";
    private final ExecutorService fileWriter = Executors.newSingleThreadExecutor();
    private WebView page;
    private P1Printer printer;
    private SharedPreferences storage;
    private MaintenanceLog history;
    private boolean recording;
    private byte[] exportBytes;
    private boolean destroyed, pageLoaded;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        storage = getSharedPreferences("pawprint", MODE_PRIVATE);
        history = new MaintenanceLog(new File(getNoBackupFilesDir(), "maintenance"));
        recording = storage.getBoolean("recording", true);
        log("[启动] " + PROFILE);
        printer = new P1Printer(this::send, this::log);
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
            @Override public void onPageFinished(WebView view, String url) { pageLoaded = true; }
        });
        page.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                if (message.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR) {
                    String src = message.sourceId();
                    String file = (ORIGIN+"studio.js").equals(src) ? "studio.js" :
                            (ORIGIN+"label.js").equals(src) ? "label.js" : "WebView";
                    log("[界面错误] " + file + ":" + message.lineNumber());
                }
                return true;
            }
        });
        page.addJavascriptInterface(new AppBridge(), "PawAndroid");
        page.loadUrl(ORIGIN + "index.html");
    }

    private final class AppBridge {
        @JavascriptInterface public String read() { return storage.getString("studio", "{}"); }
        @JavascriptInterface public String lastTrace() { return storage.getString("lastTrace", ""); }
        @JavascriptInterface public boolean save(String state) {
            if (state == null || state.length() > 512000) return false;
            storage.edit().putString("studio", state).apply();
            return true;
        }
        @JavascriptInterface public void post(String json) {
            if (json == null || json.length() > 1100000) return;
            runOnUiThread(() -> { if (!destroyed) handle(json); });
        }
    }

    private void log(String facts) {
        if (!recording || destroyed) return;
        String line = history.line(facts);
        fileWriter.execute(() -> history.append(line));
    }

    private void showLogs() {
        fileWriter.execute(() -> {
            String text = MaintenanceLog.tail(history.read());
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
        if ("trace".equals(type) && recording && !"".equals(fields[1])) {
            storage.edit().putString("lastTrace", (String) fields[1]).apply();
        }
        JSONObject event = new JSONObject();
        try {
            event.put("type", type);
            for (int i = 0; i < fields.length; i += 2) event.put((String) fields[i], fields[i + 1]);
        } catch (JSONException e) { return; }
        String safe = event.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        page.evaluateJavascript("window.pawEvent && window.pawEvent(" + safe + ")", null);
    }

    private void handle(String json) {
        try {
            JSONObject msg = new JSONObject(json);
            switch (msg.getString("action")) {
                case "scan": scan(true); break;
                case "stop": printer.stopScan(); break;
                case "connect": printer.connect(msg.getInt("id"), msg.getInt("search")); break;
                case "disconnect": printer.disconnect(); break;
                case "sync": printer.state(); break;
                case "logs": showLogs(); break;
                case "exportLogs": exportLogs(); break;
                case "clearLogs": clearLogs(); break;
                case "record":
                    recording = msg.getBoolean("enabled");
                    storage.edit().putBoolean("recording", recording).apply();
                    if (recording) log("[记录恢复] " + PROFILE);
                    showLogs();
                    break;
                case "bluetooth": startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); break;
                case "location": startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); break;
                case "permissions": startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName()))); break;
                case "probe": printer.print(null, LabelSpec.probe(msg.getInt("w"), msg.getInt("h"))); break;
                case "pickCalibration":
                    if (photoRequest != -1) {
                        send("calibrationPhoto","request",msg.getInt("request"),"error","上一张照片还在处理，请稍后再选");
                        break;
                    }
                    photoRequest=msg.getInt("request");
                    try {
                        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
                            .putExtra(Intent.EXTRA_LOCAL_ONLY,true).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),PHOTO);
                    } catch (RuntimeException error) { replyPhoto(photoRequest,null,"无法打开选图器，请检查系统文件应用"); }
                    break;
                case "calibrationPrint": output(msg); break;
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

    private void output(JSONObject msg) throws JSONException {
        boolean calibrating="calibrationPrint".equals(msg.getString("action"));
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
            String stem = msg.optString("number", "P1").replaceAll("[^a-zA-Z0-9一-龥._-]", "_");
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
            int job = msg.getInt("job");
            if (job <= 0 || !("A".equals(kind) || "B".equals(kind))) throw new IllegalArgumentException("target");
            log("[位置校准] " + kind + " 样张 1 张，无旧补偿");
            printer.print(bitmap, spec, job, msg.getInt("session"));
            return;
        }
        if (msg.optBoolean("corrected")) log("[位置校准] 已应用，点阵补偿 X="+
                msg.optInt("calX")+" Y="+msg.optInt("calY")+"，SDK 偏移为零");
        printer.print(bitmap, spec);
    }

    private void replyPhoto(int id,String jpeg,String error) {
        photoRequest=-1;
        send("calibrationPhoto","request",id,"jpeg",jpeg,"error",error);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if(code==PHOTO) {
            int id=photoRequest;
            if(id<0) return;
            Uri uri=data==null?null:data.getData();
            if(result!=RESULT_OK || uri==null) { replyPhoto(id,null,"已取消选图，设置未改变"); return; }
            fileWriter.execute(()->{
                try {
                    String jpeg=CalibrationPhoto.decode(getContentResolver(),uri);
                    runOnUiThread(()->replyPhoto(id,jpeg,""));
                } catch (Exception | OutOfMemoryError ex) {
                    runOnUiThread(()->replyPhoto(id,null,"照片读取失败，请改用清晰的本地 JPEG 或 PNG"));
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
                runOnUiThread(() -> send("notice", "message", "打印日志已保存为 TXT"));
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
        if (pageLoaded) handle("{\"action\":\"sync\"}");
    }

    @Override public void onBackPressed() {
        page.evaluateJavascript("window.pawBack ? window.pawBack() : false", handled -> {
            if (!destroyed && !"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override protected void onDestroy() {
        log("[结束] 关闭应用会话，打印任务在途=" + printer.busy());
        destroyed = true;
        printer.dispose();
        fileWriter.shutdown();
        page.removeJavascriptInterface("PawAndroid");
        ((FrameLayout)page.getParent()).removeView(page);
        page.destroy();
        super.onDestroy();
    }
}
