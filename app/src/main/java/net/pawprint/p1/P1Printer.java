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

/** All mutable state lives on the main looper. Only opaque selection indices cross the bridge. */
final class P1Printer {
    interface Events { void send(String type, Object... fields); }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Events events;
    private final List<Target> devices = new ArrayList<>();
    private LPAPI api;
    private Target selected;
    private BluetoothLeScanner scanner;
    private ScanCallback fallback;
    private boolean scanning, ready, printing, disposed;
    private int session, search, nextPage, livePage;
    private Bitmap activeBitmap;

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

    P1Printer(Events sink) { events = sink; }

    private void ensureApi() {
        if (api != null) return;
        final int token = ++session;
        api = LPAPI.Factory.createInstance(new LPAPI.Callback() {
            private void post(Runnable action) {
                main.post(() -> {
                    if (disposed || token != session || api == null) return;
                    try { action.run(); } catch (RuntimeException e) { reset("蓝牙通信异常，请重新连接 P1"); }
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
                    if (!current(address)) return;
                    if (state == PrinterState.Connected || state == PrinterState.Connected2) {
                        main.removeCallbacks(connectTimeout);
                        ready = true;
                        state();
                    } else if (state == PrinterState.Disconnected) {
                        reset(ready ? "P1 已断开连接" : "连接失败，请确认打印机已开机且未被微打占用");
                    }
                });
            }

            @Override public void onProgressInfo(IDzPrinter.ProgressInfo info, Object value) { }

            @Override public void onPrintProgress(PrinterAddress address, IDzPrinter.PrintData data,
                                                  PrintProgress progress, Object info) {
                post(() -> {
                    if (!printing || !current(address)) return;
                    // Ignore any delayed completion belonging to a previous submission.
                    if (data != null && data.printParam != null &&
                            data.printParam.getInt(PrintParamName.PAGE_KEY, livePage) != livePage) return;
                    if (progress == PrintProgress.Success) {
                        finish(true, "打印完成");
                    } else if (progress == PrintProgress.Failed) {
                        finish(false, failure(String.valueOf(info)));
                    } else if (progress == PrintProgress.StartCopy && info instanceof Integer) {
                        events.send("progress", "copy", info);
                    }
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
    private final Runnable connectTimeout = () -> reset("连接超时，请唤醒 P1，关闭其他占用蓝牙的打印应用");
    private final Runnable printTimeout = () -> reset("等待打印机回执超时");

    void scan(BluetoothAdapter bluetooth) {
        if (selected != null) { state(); return; }
        stopScan();
        ensureApi();
        search++;
        devices.clear();
        scanning = true;
        devices();
        // A system-paired Classic Bluetooth P1 remains selectable if BLE discovery is unavailable.
        for (BluetoothDevice device : bluetooth.getBondedDevices()) add(new Target(device, device.getName(), "已配对"));
        try {
            if (!api.discovery()) scanning = false;
        } catch (RuntimeException error) { scanning = false; }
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
                    if (generation == search && fallback == this) { stopScan(); devices(); }
                }
            };
            scanning = true;
            scanner.startScan(fallback);
            main.postDelayed(scanTimeout, 9000);
        } catch (RuntimeException e) { stopScan(); }
    }

    private void add(Target t) {
        if (t.name == null || t.mac == null || !t.name.trim().toUpperCase(Locale.ROOT).matches("P1(?:$|[-_ ].*)")) return;
        for (Target entry : devices) {
            if (entry.mac.equalsIgnoreCase(t.mac) && entry.transport.equals(t.transport)) return;
        }
        devices.add(t);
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
        events.send("devices", "items", list, "scanning", scanning);
    }

    void stopScan() {
        main.removeCallbacks(scanTimeout);
        if (!scanning) return;
        scanning = false;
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
        state();
        main.postDelayed(connectTimeout, 24000);
        boolean started = selected.address != null ? api.openPrinterByAddress(selected.address)
                : api.openPrinter(selected.paired);
        if (!started) reset("未能开始连接，请确认蓝牙和附近设备权限");
    }

    void state() {
        if (ready && (api == null || !api.isPrinterOpened()) && !printing) {
            reset("打印机已离线，请重新连接");
            return;
        }
        events.send("state", "name", selected == null ? "" : selected.name,
                "status", printing ? "printing" : ready ? "ready" : selected != null ? "connecting" : "offline");
    }

    void print(Bitmap bitmap, LabelSpec spec) {
        if (printing) { state(); return; }
        if (api == null || !ready || selected == null || !api.isPrinterOpened()) {
            reset("请先连接 P1，再点一键打印");
            return;
        }
        PrinterInfo info = api.getPrinterInfo();
        if (info == null || !spec.fitsPrinter(info.deviceDPI, info.deviceWidth)) {
            events.send("result", "ok", false, "message", "请检查打印机分辨率及标签宽度，或重新连接 P1");
            return;
        }
        if (info.deviceAddress != null && !info.deviceAddress.isEmpty() &&
                !info.deviceAddress.equalsIgnoreCase(selected.mac)) {
            reset("打印机已改变，请重新选择设备");
            return;
        }
        Bundle params = new Bundle();
        params.putInt(PrintParamName.PRINT_COPIES, spec.copies);
        params.putInt(PrintParamName.PRINT_DARKNESS, spec.darkness);
        params.putInt(PrintParamName.PRINT_SPEED, spec.speed);
        params.putInt(PrintParamName.GAP_TYPE, PrintParamValue.GAP_GAP);
        params.putInt(PrintParamName.GAP_LENGTH_01MM, spec.gap100);
        params.putInt(PrintParamName.PRINT_ALIGNMENT, PrintParamValue.PRINT_ALIGNMENT_CENTER);
        params.putInt(PrintParamName.HORIZONTAL_OFFSET_PX, spec.shiftDots);
        livePage = nextPage = (nextPage % 65535) + 1;
        params.putInt(PrintParamName.PAGE_KEY, livePage);
        activeBitmap = bitmap;
        printing = true;
        state();
        main.postDelayed(printTimeout, 35000L + spec.copies * 14000L);
        // true only acknowledges queuing, not successful paper output.
        if (!api.printBitmap(activeBitmap, params)) finish(false, "打印任务未被接受，请检查纸仓和蓝牙");
    }

    private void finish(boolean ok, String message) {
        main.removeCallbacks(printTimeout);
        printing = false;
        activeBitmap = null;
        events.send("result", "ok", ok, "message", message);
        state();
    }

    void disconnect() {
        if (printing) { events.send("notice", "message", "请等本次打印结束"); return; }
        reset("");
    }

    void reset(String message) {
        session++;
        main.removeCallbacksAndMessages(null);
        boolean uncertain = printing;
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
        state();
        if (uncertain) events.send("result", "ok", false, "message", message + "，请先核对出纸，避免重打");
        else if (!message.isEmpty()) events.send("error", "message", message);
    }

    void dispose() { disposed = true; reset(""); }

    private static String failure(String reason) {
        switch (reason) {
            case "No_Paper": case "No_Label": case "Usedup_Label": return "没有检测到标签纸，请装好纸卷再试";
            case "CoverOpened": return "纸仓盖未合紧，请合上纸仓盖";
            case "TphTooHot": return "打印头过热，请稍等几分钟";
            case "VolTooLow": return "打印机电量过低，请先充电";
            case "Cancelled": return "打印已取消，请核对出纸";
            case "IsPrinting": case "IsRotating": return "打印机忙，请稍后再试";
            default: return "打印未完成，请检查设备（" + reason + "）";
        }
    }
}
