package net.pawprint.p1;

import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.content.Context;
import android.os.Handler;
import java.util.UUID;
import java.util.function.IntConsumer;

/** Standard BLE Battery Service. Never write to, or disconnect, the SDK link. */
final class PrinterBattery {
    private static final UUID SERVICE = PrinterLink.bluetoothUuid(0x180F);
    private static final UUID LEVEL = PrinterLink.bluetoothUuid(0x2A19);
    private final Context context;
    private final Handler main;
    private BluetoothGatt client;
    private IntConsumer callback;
    private final Runnable timeout = () -> finish(-1);

    PrinterBattery(Context context, Handler main) {
        this.context = context.getApplicationContext();
        this.main = main;
    }

    boolean reading() { return client != null; }

    void close() {
        main.removeCallbacks(timeout);
        BluetoothGatt g = client;
        callback = null;
        client = null;
        if (g != null) try { g.close(); } catch (RuntimeException ignored) { }
    }

    private void finish(int value) {
        IntConsumer result = callback;
        close();
        if (result != null) result.accept(value);
    }

    void read(String address, boolean manual, IntConsumer result) {
        if (client != null) return;
        callback = result;
        try {
            BluetoothManager manager = context.getSystemService(BluetoothManager.class);
            BluetoothDevice device = manager.getAdapter().getRemoteDevice(address);
            // Don't open a second transport implicitly for a Classic printer.
            boolean connected = manager.getConnectedDevices(BluetoothProfile.GATT).contains(device);
            if (connected || (manual && device.getType() == BluetoothDevice.DEVICE_TYPE_DUAL)) {
                client = device.connectGatt(context, false, listener, BluetoothDevice.TRANSPORT_LE);
                if (client != null) { main.postDelayed(timeout, 6500); return; }
            }
        } catch (RuntimeException ignored) { }
        finish(-1);
    }

    private final BluetoothGattCallback listener = new BluetoothGattCallback() {
        private void run(BluetoothGatt g, Runnable action) {
            main.post(() -> {
                if (client != g) return;
                try { action.run(); } catch (RuntimeException ignored) { finish(-1); }
            });
        }
        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            run(g, () -> {
                if (status != BluetoothGatt.GATT_SUCCESS || state == BluetoothProfile.STATE_DISCONNECTED) finish(-1);
                else if (state == BluetoothProfile.STATE_CONNECTED && !g.discoverServices()) finish(-1);
            });
        }
        @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
            run(g, () -> {
                BluetoothGattService service = status == BluetoothGatt.GATT_SUCCESS ? g.getService(SERVICE) : null;
                BluetoothGattCharacteristic c = service == null ? null : service.getCharacteristic(LEVEL);
                if (c == null || (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_READ) == 0
                        || !g.readCharacteristic(c)) finish(-1);
            });
        }
        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            onCharacteristicRead(g, c, c.getValue(), status);
        }
        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value, int status) {
            if (LEVEL.equals(c.getUuid()) && c.getService() != null && SERVICE.equals(c.getService().getUuid())) {
                int n = status == BluetoothGatt.GATT_SUCCESS ? PrinterLink.percent(value) : -1;
                run(g, () -> finish(n));
            }
        }
    };
}
