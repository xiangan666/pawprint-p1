package net.pawprint.p1;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import com.dothantech.lpapi.LPAPI;
import com.dothantech.printer.IDzPrinter;
import com.dothantech.printer.IDzPrinter.PrintParamName;
import com.dothantech.printer.IDzPrinter.PrintParamValue;
import com.dothantech.printer.IDzPrinter.PrinterAddress;
import com.dothantech.printer.IDzPrinter.PrinterInfo;
import com.dothantech.printer.IDzPrinter.PrinterState;
import com.dothantech.printer.IDzPrinter.PrintProgress;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

/** All mutable state lives on the main looper. Only opaque selection indices cross the bridge. */
final class P1Printer {
    interface Events { void send(String type, Object... fields); }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Events events;
    private final Consumer<String> log;
    private final List<Target> devices = new ArrayList<>();
    private LPAPI api;
    private Target selected;
    private BluetoothLeScanner scanner;
    private ScanCallback fallback;
    private boolean scanning, ready, printing, disposed;
    private int session, search, nextPage, livePage, liveJob, epoch, dpi, width;
    private Bitmap activeBitmap;
    private final StringBuilder trace = new StringBuilder();
    private long startedAt;
    private boolean disconnectedDuringPrint, foreground, retryWaiting;
    private PrinterLink link = new PrinterLink();
    private final PrinterBattery battery;
    private int level = -1;
    private long lastBattery;

    // Only fixed status strings, numeric job parameters and enum names. Never record
    // the printer address, displayed name, asset fields, bitmap or exception text.
    private void record(String step) {
        log.accept("[任务 #" + livePage + "] " + step);
        trace.append(String.format(Locale.ROOT, "\n+%.2f s  %s", (SystemClock.elapsedRealtime()-startedAt)/1000.0, step));
        events.send("trace", "text", trace.toString());
    }

    private void beginTrace(LabelSpec spec, PrinterInfo info) {
        startedAt = SystemClock.elapsedRealtime();
        trace.setLength(0);
        trace.append("P1 · 1.6.1 · ").append(liveJob > 0 ? "校准样张" : spec.testOnly ? "文字测试" : spec.light ? "轻印标签" : "标准标签")
                .append(" · ").append(info.getAddressType()).append("\n")
                .append(spec.dotsWide/8).append(" × ").append(spec.dotsHigh/8).append(" mm · ")
                .append(spec.copies).append(" 张 · 浓度 ").append(spec.darkness+1).append(" · 速度 ").append(spec.speed+1);
        if (!spec.testOnly) trace.append("\n间隙 ").append(spec.gap100/100.0).append(" mm · 偏移 ").append(spec.shiftDots).append(" 点");
        log.accept("[任务 #" + livePage + "] " + trace + " · " + spec.dotsWide + "×" + spec.dotsHigh + " dots");
        log.accept("[设备] DPI=" + info.deviceDPI + " width=" + info.deviceWidth + " 固件=" +
                MaintenanceLog.version(info.softwareVersion) + " 硬件=" + MaintenanceLog.version(info.deviceVersion));
        record("设备已连接，准备提交");
    }

    private static final class Target {
        final String name, mac, transport;
        final PrinterAddress address;
        final BluetoothDevice paired;

        Target(PrinterAddress address) {
            this.address = address;
            name = address.shownName;
            mac = address.macAddress;
            transport = String.valueOf(address.addressType);
            paired = null;
        }

        Target(BluetoothDevice device, String name, String transport) {
            address = null;
            this.name = name;
            mac = device.getAddress();
            this.transport = transport;
            paired = device;
        }
    }

    P1Printer(android.content.Context context, Events sink, Consumer<String> logger) {
        events = sink; log = logger; battery = new PrinterBattery(context, main);
    }
    boolean busy() { return printing; }

    private void ensureApi() {
        if (api != null) return;
        final int token = ++session;
        api = LPAPI.Factory.createInstance(new LPAPI.Callback() {
            private void post(Runnable action) {
                main.post(() -> {
                    if (disposed || token != session || api == null) return;
                    try { action.run(); } catch (RuntimeException | LinkageError e) {
                        log.accept("[回调异常] " + MaintenanceLog.fault(e));
                        reset("蓝牙通信异常，请重新连接 P1");
                    }
                });
            }

            @Override public void onPrinterDiscovery(PrinterAddress address, Object progress) {
                post(() -> {
                    if (scanning && address != null && PrinterAddress.isBluetooth(address)) {
                        add(new Target(address));
                    }
                });
            }

            @Override public void onStateChange(PrinterAddress address, PrinterState state) {
                post(() -> {
                    log.accept("[SDK 状态] " + state.name() + " 当前连接=" + current(address));
                    if (!current(address)) return;
                    if (state == PrinterState.Connected || state == PrinterState.Connected2) {
                        if (disconnectedDuringPrint) return;
                        main.removeCallbacks(connectTimeout);
                        if (!ready) {
                            link.opened(SystemClock.elapsedRealtime());
                            if (foreground) main.postDelayed(monitor, 1800);
                        }
                        PrinterInfo info = api.getPrinterInfo();
                        if (info != null) { dpi = info.deviceDPI; width = info.deviceWidth; }
                        ready = true;
                        state();
                    } else if (state == PrinterState.Printing && printing) {
                        record("SDK 报告打印中");
                    } else if (state == PrinterState.Disconnected) {
                        if (printing) {
                            if (disconnectedDuringPrint) return;
                            disconnectedDuringPrint = true;
                            ready = false;
                            level = -1;
                            events.send("interrupted", "session", session, "message", "蓝牙中断，已停止后续打印，请核对出纸");
                            record("蓝牙连接中断，等待最终回执");
                            // The SDK may report Disconnected before its specific Failed reason.
                            main.postDelayed(() -> recover("连接中断，未收到最终回执"), 650);
                        } else recover(ready ? "P1 已断开连接" : "连接失败，请确认打印机已开机且未被微打占用");
                    }
                });
            }

            @Override public void onProgressInfo(IDzPrinter.ProgressInfo info, Object value) {
                if (info != null) post(() -> log.accept("[SDK 蓝牙] " + info.name()));
            }

            @Override public void onPrintProgress(PrinterAddress address, IDzPrinter.PrintData data,
                                                  PrintProgress progress, Object info) {
                post(() -> {
                    if (!printing || !current(address)) {
                        log.accept("[SDK 回执] 忽略非当前任务 " + progress.name());
                        return;
                    }
                    // Ignore any delayed completion belonging to a previous submission.
                    boolean hasKey = data != null && data.printParam != null && data.printParam.containsKey(PrintParamName.PAGE_KEY);
                    if (hasKey && data.printParam.getInt(PrintParamName.PAGE_KEY, -1) != livePage) {
                        log.accept("[SDK 回执] 旧页 " + progress.name());
                        return;
                    }
                    // A success without the exact SDK key must never authorize another page.
                    if (liveJob != 0 && progress == PrintProgress.Success && !hasKey &&
                            (data == null || !Integer.toString(livePage).equals(String.valueOf(data.pageKey)))) {
                        record("忽略缺少当前页标识的回执，等待确认");
                        return;
                    }
                    log.accept("[SDK 回执] " + progress.name() + (data == null ? "" :
                            " page=" + data.pageKey + " copy=" + data.printCopy) +
                            (info instanceof Integer ? " count=" + info : ""));
                    if (progress == PrintProgress.Success) {
                        if (disconnectedDuringPrint) finish(false, "蓝牙中断，请先核对出纸，避免重打");
                        else finish(true, "打印完成");
                    } else if (progress == PrintProgress.Failed) {
                        String reason = info instanceof Enum<?> ? ((Enum<?>) info).name() : "Other";
                        record("SDK 失败码：" + reason);
                        finish(false, failure(reason));
                    } else if (progress == PrintProgress.StartCopy && info instanceof Integer) {
                        record("开始第 " + info + " 张");
                        events.send("progress", "copy", info, "job", liveJob, "session", session, "pageKey", livePage);
                    } else if (progress == PrintProgress.DataEnded) record("数据传输结束，等待出纸结果");
                });
            }
        });
        if (api == null) throw new IllegalStateException("LPAPI");
    }

    private boolean current(PrinterAddress address) {
        return selected != null && (address == null || address.macAddress == null ||
                selected.mac.equalsIgnoreCase(address.macAddress));
    }

    private final Runnable scanTimeout = () -> { stopScan(); devices(); };
    private final Runnable connectTimeout = () -> recover("连接超时，请唤醒 P1，关闭其他占用蓝牙的打印应用");
    private final Runnable printTimeout = () -> recover("等待打印机回执超时");

    void foreground(boolean active) {
        foreground = active;
        main.removeCallbacks(monitor);
        main.removeCallbacks(reopen);
        if (!active) {
            // Invalidate even bridge messages delayed until after the Activity resumes.
            epoch++;
            events.send("paused", "epoch", epoch);
            if (battery.reading()) lastBattery = 0;
            battery.close();
        }
        else if (retryWaiting) main.postDelayed(reopen, 1200);
        else if (ready) main.postDelayed(monitor, 1200);
    }

    private final Runnable monitor = new Runnable() {
        @Override public void run() {
            if (!foreground || disposed || !ready || api == null) return;
            boolean open = true;
            if (!printing) {
                try { open = api.isPrinterOpened(); } catch (RuntimeException | LinkageError ignored) { open = false; }
                if (link.lost(open)) { recover("P1 已离线"); return; }
                if (open && (lastBattery == 0 || (level >= 0 && SystemClock.elapsedRealtime() - lastBattery >= 120000))) battery(false);
            }
            main.postDelayed(this, open ? 12000 : 1200);
        }
    };

    void battery(boolean manual) {
        if (!foreground || !ready || printing || selected == null || battery.reading()) return;
        lastBattery = SystemClock.elapsedRealtime();
        events.send("battery", "session", session, "reading", true, "level", level);
        battery.read(selected.mac, manual, n -> {
            level = n;
            events.send("battery", "session", session, "level", n);
            if (manual && n < 0) events.send("notice", "message", "未读到标准蓝牙电量，当前连接或固件可能不支持");
        });
    }

    private void recover(String reason) {
        int delay = disposed || selected == null ? 0 : link.retry(SystemClock.elapsedRealtime());
        if (delay == 0) {
            reset(link.attempt() >= 3 ? "重连 3 次未恢复，请重新搜索 P1" : reason);
            return;
        }
        Target previous = selected;
        release(reason, true);
        selected = previous;
        retryWaiting = true;
        log.accept("[重连] 等待第 " + link.attempt() + " 次尝试，不重发任务");
        state();
        if (foreground) main.postDelayed(reopen, delay);
    }

    private final Runnable reopen = () -> {
        if (disposed || !foreground || selected == null || !retryWaiting) return;
        retryWaiting = false;
        try { ensureApi(); startConnection(); }
        catch (SecurityException denied) { reset("请检查蓝牙权限"); }
        catch (RuntimeException | LinkageError failure) { recover("未恢复 P1 连接，请重新搜索"); }
    };

    void scan(BluetoothAdapter bluetooth) {
        if (selected != null) { state(); return; }
        stopScan();
        ensureApi();
        search++;
        log.accept("[搜索] 第 " + search + " 次，检查已配对设备并启动 SDK 搜索");
        devices.clear();
        scanning = true;
        devices();
        // A system-paired Classic Bluetooth P1 remains selectable if BLE discovery is unavailable.
        for (BluetoothDevice device : bluetooth.getBondedDevices()) add(new Target(device, device.getName(), "已配对"));
        try {
            if (!api.discovery()) { scanning = false; log.accept("[搜索] SDK 未启动"); }
        } catch (RuntimeException error) { scanning = false; log.accept("[搜索异常] " + MaintenanceLog.fault(error)); }
        // Some SDK / Android combinations require location for discovery even with
        // NEARBY_DEVICES granted. Use Android BLE discovery as a second, bounded pass.
        int generation = search;
        if (scanning) {
            main.postDelayed(() -> {
                if (generation != search || !scanning || !devices.isEmpty()) return;
                stopScan();
                scanBle(bluetooth, generation);
                devices();
            }, 8500);
            main.postDelayed(scanTimeout, 16000);
        } else scanBle(bluetooth, generation);
        devices();
    }

    private void scanBle(BluetoothAdapter bluetooth, int generation) {
        try {
            log.accept("[搜索] 切换至 Android BLE 扫描");
            scanner = bluetooth.getBluetoothLeScanner();
            if (scanner == null) return;
            fallback = new ScanCallback() {
                @Override public void onScanResult(int callbackType, ScanResult result) {
                    if (generation != search || !scanning || disposed || fallback != this) return;
                    BluetoothDevice device = result.getDevice();
                    String name = result.getScanRecord() == null ? null : result.getScanRecord().getDeviceName();
                    try { add(new Target(device, name == null ? device.getName() : name, "BLE")); }
                    catch (SecurityException e) { stopScan(); devices(); }
                }
                @Override public void onScanFailed(int code) {
                    if (generation == search && fallback == this) {
                        log.accept("[搜索失败] BLE code=" + code);
                        stopScan(); devices();
                    }
                }
            };
            scanning = true;
            scanner.startScan(fallback);
            main.postDelayed(scanTimeout, 9000);
        } catch (RuntimeException e) { log.accept("[BLE 异常] " + MaintenanceLog.fault(e)); stopScan(); }
    }

    private void add(Target t) {
        if (t.name == null || t.mac == null || !t.name.trim().toUpperCase(Locale.ROOT).matches("P1(?:$|[-_ ].*)")) return;
        for (Target entry : devices) {
            if (entry.mac.equalsIgnoreCase(t.mac) && entry.transport.equals(t.transport)) return;
        }
        devices.add(t);
        log.accept("[发现] P1 候选 " + devices.size() + " · " + t.transport);
        devices();
    }

    private void devices() {
        JSONArray list = new JSONArray();
        for (int index = 0; index < devices.size(); index++) {
            Target t = devices.get(index);
            JSONObject item = new JSONObject();
            try {
                item.put("name", t.name).put("transport", t.transport).put("id", index).put("search", search);
            } catch (org.json.JSONException ignored) { continue; }
            list.put(item);
        }
        // Even an empty list invalidates all candidates from the preceding scan.
        events.send("devices", "items", list, "search", search, "scanning", scanning);
    }

    void stopScan() {
        main.removeCallbacks(scanTimeout);
        if (!scanning) return;
        scanning = false;
        log.accept("[搜索] 已停止，候选数量=" + devices.size());
        try {
            if (fallback != null && scanner != null) scanner.stopScan(fallback);
            else if (api != null) api.stopDiscovery();
        } catch (RuntimeException ignored) { }
        fallback = null;
        scanner = null;
    }

    void connect(int id, int generation) {
        if (selected != null) { state(); return; }
        if (generation != search || id < 0 || id >= devices.size()) {
            events.send("error", "message", "设备列表已更新，请重新搜索");
            return;
        }
        stopScan();
        ensureApi();
        selected = devices.get(id);
        link = new PrinterLink();
        startConnection();
    }

    private void startConnection() {
        log.accept("[连接] 入口=" + selected.transport + " · " + (selected.address != null ? "openPrinterByAddress" : "openPrinter"));
        state();
        main.postDelayed(connectTimeout, 24000);
        boolean started = selected.address != null ? api.openPrinterByAddress(selected.address)
                : api.openPrinter(selected.paired);
        if (!started) recover("未能开始连接，请确认蓝牙和附近设备权限");
    }

    void state() { state(0); }

    private void state(int completedJob) {
        events.send("state", "name", selected == null ? "" : selected.name, "session", session,
                "battery", ready ? level : -1, "retry", !ready && selected != null ? link.attempt() : 0,
                "reading", battery.reading(), "epoch", epoch, "queued", link.queued(), "dpi", dpi, "width", width,
                "job", printing ? liveJob : completedJob, "pageKey", printing || completedJob != 0 ? livePage : 0,
                "status", printing ? "printing" : ready ? "ready" : selected != null ? "connecting" : "offline");
    }

    void print(Bitmap bitmap, LabelSpec spec) { print(bitmap, spec, 0, session); }

    private void result(int job, int token, int key, boolean ok, String message) {
        events.send("result", "job", job, "session", token, "pageKey", key, "ok", ok, "message", message);
    }

    void print(Bitmap bitmap, LabelSpec spec, int job, int expectedSession) {
        print(bitmap, spec, job, expectedSession, 0, epoch);
    }

    void print(Bitmap bitmap, LabelSpec spec, int job, int expectedSession, int key, int expectedEpoch) {
        if (!foreground || expectedEpoch != epoch || printing || expectedSession != session ||
                (job < 0 && !link.claim(job, key))) {
            result(job, expectedSession, key, false, "应用、连接或任务已改变，本次未提交，请核对出纸");
            state();
            return;
        }
        if (api == null || !ready || selected == null || !api.isPrinterOpened()) {
            result(job, session, key, false, "连接暂未就绪，本次未提交，请稍后手动打印");
            if (ready) recover("P1 已离线"); else state();
            return;
        }
        PrinterInfo info = api.getPrinterInfo();
        if (info == null || !spec.fitsPrinter(info.deviceDPI, info.deviceWidth)) {
            log.accept("[预检] " + (info==null ? "设备信息为空" : "不匹配 DPI=" + info.deviceDPI + " width=" + info.deviceWidth));
            result(job, session, key, false, "请检查打印机分辨率及标签宽度，或重新连接 P1");
            return;
        }
        if (info.deviceAddress != null && !info.deviceAddress.isEmpty() &&
                !info.deviceAddress.equalsIgnoreCase(selected.mac)) {
            reset("打印机已改变，请重新选择设备");
            return;
        }
        if (!spec.testOnly && (bitmap == null || !spec.matches(bitmap.getWidth(), bitmap.getHeight()))) {
            result(job, session, key, false, "点阵尺寸错误，未提交打印");
            return;
        }
        if (battery.reading()) { battery.close(); lastBattery = 0; }
        liveJob = job;
        if (job < 0) livePage = key;
        else {
            livePage = 2 * nextPage + 1;
            nextPage = (nextPage + 1) % 32768;
        }
        beginTrace(spec, info);
        if (bitmap != null) logInk(bitmap);
        Bundle params = new Bundle();
        params.putInt(PrintParamName.PRINT_COPIES, spec.copies);
        params.putInt(PrintParamName.PRINT_DARKNESS, spec.darkness);
        params.putInt(PrintParamName.PRINT_SPEED, spec.speed);
        if (!spec.testOnly) {
            params.putInt(PrintParamName.GAP_TYPE, PrintParamValue.GAP_GAP);
            params.putInt(PrintParamName.GAP_LENGTH_01MM, spec.gap100);
            params.putInt(PrintParamName.PRINT_ALIGNMENT, PrintParamValue.PRINT_ALIGNMENT_CENTER);
            params.putInt(PrintParamName.HORIZONTAL_OFFSET_PX, spec.shiftDots);
            params.putInt(PrintParamName.VERTICAL_OFFSET_PX, 0);
        }
        params.putInt(PrintParamName.PAGE_KEY, livePage);
        activeBitmap = bitmap;
        printing = true;
        state();
        main.postDelayed(printTimeout, 35000L + spec.copies * 14000L);
        boolean accepted;
        if (spec.testOnly) {
            log.accept("[提交] startJob → drawTextRegular → commitJobWithParam，沿用设备纸张设置");
            if (!api.startJob(spec.dotsWide / 8.0, spec.dotsHigh / 8.0, 0)) {
                finish(false, "SDK 未能创建测试页，未提交打印");
                return;
            }
            if (!api.drawTextRegular("P1", 3, 3, 12, 6, 3.0, 0)) {
                api.abortJob();
                finish(false, "SDK 未能生成测试文字，未提交打印");
                return;
            }
            accepted = api.commitJobWithParam(params);
        } else {
            log.accept("[提交] printBitmap，不干胶，居中");
            accepted = api.printBitmap(activeBitmap, params);
        }
        // Never resend or switch transport on an ambiguous result.
        if (accepted) record("SDK 已接受任务");
        else finish(false, "打印任务未被接受，请检查纸仓和蓝牙");
    }

    private void logInk(Bitmap bitmap) {
        int width=bitmap.getWidth(), height=bitmap.getHeight(), peak=0, total=0;
        int[] row = new int[width];
        for (int y=0; y<height; y++) {
            bitmap.getPixels(row, 0, width, 0, y, width, 1);
            int dark=0;
            for (int pixel : row) if ((pixel & 255) < 128) dark++;
            peak=Math.max(peak,dark);
            total+=dark;
        }
        log.accept(String.format(Locale.ROOT,"[位图] 单行最多黑点 %d/%d，全图黑点比例 %.1f%%", peak,width,100.0*total/(width*height)));
    }

    private void finish(boolean ok, String message) {
        main.removeCallbacks(printTimeout);
        record(ok ? "SDK 返回成功" : message);
        printing = false;
        activeBitmap = null;
        int job = liveJob;
        liveJob = 0;
        result(job, session, livePage, ok, message);
        if (disconnectedDuringPrint || !api.isPrinterOpened()) recover("P1 已断开连接");
        else state(job);
    }

    void disconnect() {
        if (printing) { events.send("notice", "message", "请等本次打印结束"); return; }
        reset("");
    }

    void reset(String message) {
        release(message, false);
    }

    private void release(String message, boolean recovering) {
        battery.close(); level = -1; lastBattery = 0; retryWaiting = false;
        dpi = width = 0;
        if (!recovering) link = new PrinterLink();
        log.accept("[会话结束] " + (message.isEmpty() ? "释放连接" : message) + "，任务在途=" + printing);
        int job = liveJob, token = session;
        liveJob = 0;
        session++;
        main.removeCallbacksAndMessages(null);
        boolean uncertain = printing;
        if (uncertain && !disposed) record(message + "，结果未知；未自动重发");
        disconnectedDuringPrint = false;
        ready = printing = false;
        activeBitmap = null;
        selected = null;
        devices.clear();
        stopScan();
        if (api != null) {
            try { api.quit(); } catch (RuntimeException ignored) { }
            api = null;
        }
        if (disposed) return;
        // Deliver a pending failure before publishing the new session; otherwise
        // the WebView must discard the old receipt as stale, losing its reason.
        if (uncertain) result(job, token, livePage, false, message + "，请先核对出纸，避免重打");
        if (recovering) return;
        state();
        if (!uncertain && !message.isEmpty()) events.send("error", "message", message);
    }

    void dispose() { disposed = true; reset(""); }

    private static String failure(String reason) {
        switch (reason) {
            case "No_Paper": case "No_Label": case "Usedup_Label": return "没有检测到标签纸，请装好纸卷再试";
            case "CoverOpened": return "纸仓盖未合紧，请合上纸仓盖";
            case "TphTooHot": return "打印头过热，请稍等几分钟";
            case "VolTooLow": return "打印机报告电压过低，请停止打印并检查供电";
            case "VolTooHigh": return "打印机报告电压过高，请停用并联系售后";
            case "TphTooCold": return "打印头温度过低，请在室温下静置";
            case "TphNotFound": return "未检测到打印头，请停用并联系售后";
            case "Disconnected": return "传输中断，先核对出纸和电源状态";
            case "Timeout": return "打印机响应超时，先核对出纸和电源状态";
            case "Cancelled": return "打印已取消，请核对出纸";
            case "IsPrinting": case "IsRotating": return "打印机忙，请稍后再试";
            default: return "打印未完成，请检查设备（" + reason + "）";
        }
    }
}
