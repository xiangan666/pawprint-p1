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
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int ACCESS = 301, EXPORT = 302;
    private static final String ORIGIN = "file:///android_asset/";
    private final ExecutorService fileWriter = Executors.newSingleThreadExecutor();
    private WebView page;
    private P1Printer printer;
    private SharedPreferences storage;
    private byte[] exportBytes;
    private boolean destroyed, pageLoaded;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        storage = getSharedPreferences("pawprint", MODE_PRIVATE);
        printer = new P1Printer(this::send);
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
                if (url.startsWith(ORIGIN) && !url.contains("..") && !url.contains("%")) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView view, String url) { pageLoaded = true; }
        });
        page.addJavascriptInterface(new AppBridge(), "PawAndroid");
        page.loadUrl(ORIGIN + "index.html");
    }

    private final class AppBridge {
        @JavascriptInterface public String read() { return storage.getString("studio", "{}"); }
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

    private void send(String type, Object... fields) {
        if (destroyed) return;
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
                case "bluetooth": startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); break;
                case "location": startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); break;
                case "permissions": startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName()))); break;
                case "print": case "export": output(msg); break;
            }
        } catch (SecurityException e) {
            printer.reset("请在系统设置中允许蓝牙相关权限");
        } catch (JSONException | IllegalArgumentException e) {
            send("error", "message", "请检查标签尺寸、图片及打印设置");
        } catch (android.content.ActivityNotFoundException e) {
            exportBytes = null;
            send("error", "message", "手机缺少对应的系统应用");
        } catch (RuntimeException | LinkageError e) {
            printer.reset("设备服务异常，请检查蓝牙后重试");
        }
    }

    private void scan(boolean request) {
        boolean nearby = Build.VERSION.SDK_INT >= 31;
        String[] required = nearby ? new String[]{ Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN }
                : new String[]{ Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION };
        for (String permission : required) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
                if (request) requestPermissions(required, ACCESS);
                else send("error", "message", nearby ? "请允许「附近的设备」权限，再搜索 P1" : "此 Android 版本需要位置权限才能搜索蓝牙设备");
                return;
            }
        }
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null) send("error", "message", "这台设备不支持蓝牙，可改为导出标签图片");
        else if (!adapter.isEnabled()) send("error", "message", "蓝牙未开启，请先开启手机蓝牙");
        else printer.scan(adapter);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == ACCESS && !destroyed) {
            try { scan(false); } catch (RuntimeException | LinkageError e) { printer.reset("蓝牙初始化失败，请检查权限和蓝牙开关"); }
        }
    }

    private void output(JSONObject msg) throws JSONException {
        LabelSpec spec = new LabelSpec(msg.getInt("w"), msg.getInt("h"), msg.getInt("copies"),
                msg.getInt("density"), msg.getInt("speed"), msg.getInt("gap100"), msg.getInt("shiftDots"));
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
        printer.print(bitmap, spec);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != EXPORT) return;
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
        destroyed = true;
        printer.dispose();
        fileWriter.shutdown();
        page.removeJavascriptInterface("PawAndroid");
        ((FrameLayout)page.getParent()).removeView(page);
        page.destroy();
        super.onDestroy();
    }
}
