package ua.progresselectro.catalog;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ScannerDiagnostics")
public class ScannerDiagnosticsPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable expiry = this::stopListening;
    private BroadcastReceiver receiver;
    private volatile long keyTestUntil;

    @PluginMethod
    public void startKeyTest(PluginCall call) {
        keyTestUntil = SystemClock.elapsedRealtime() + 60_000;
        call.resolve();
    }

    @PluginMethod
    public void stopKeyTest(PluginCall call) {
        keyTestUntil = 0;
        call.resolve();
    }

    void observeKey(KeyEvent event) {
        if (SystemClock.elapsedRealtime() >= keyTestUntil ||
                (event.getAction() != KeyEvent.ACTION_DOWN && event.getAction() != KeyEvent.ACTION_MULTIPLE) ||
                event.getRepeatCount() > 0) return;
        JSObject result = new JSObject();
        result.put("keyCode", event.getKeyCode());
        result.put("scanCode", event.getScanCode());
        result.put("unicode", event.getUnicodeChar());
        String text = event.getCharacters();
        if (text != null) result.put("text", text.substring(0, Math.min(text.length(), 128)));
        notifyListeners("keySample", result);
    }

    @PluginMethod
    public void snapshot(PluginCall call) {
        Context context = getContext();
        UsbManager usb = (UsbManager) context.getSystemService(Context.USB_SERVICE);
        JSObject result = new JSObject();
        result.put("model", Build.MODEL);
        result.put("android", Build.VERSION.RELEASE);
        result.put("usbHost", context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_USB_HOST));
        JSArray devices = new JSArray();
        if (usb != null) {
            for (UsbDevice device : usb.getDeviceList().values()) {
                JSObject item = new JSObject();
                item.put("id", String.format(java.util.Locale.ROOT, "%04x:%04x", device.getVendorId(), device.getProductId()));
                item.put("permission", usb.hasPermission(device));
                item.put("device", device.getDeviceName());
                JSArray classes = new JSArray();
                for (int index = 0; index < device.getInterfaceCount(); index++) {
                    classes.put(device.getInterface(index).getInterfaceClass());
                }
                item.put("classes", classes);
                devices.put(item);
            }
        }
        result.put("devices", devices);
        call.resolve(result);
    }

    @PluginMethod
    public void probeUsb(PluginCall call) {
        Context context = getContext();
        UsbManager usb = (UsbManager) context.getSystemService(Context.USB_SERVICE);
        String name = call.getString("device", "");
        UsbDevice device = usb == null ? null : usb.getDeviceList().get(name);
        if (device == null) {
            call.reject("USB-пристрій від’єднано. Оновіть список.");
            return;
        }
        JSObject result = new JSObject();
        try {
            if (!usb.hasPermission(device)) {
                Intent intent = new Intent(context.getPackageName() + ".USB_DIAGNOSTICS_PERMISSION")
                    .setPackage(context.getPackageName());
                PendingIntent pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
                usb.requestPermission(device, pending);
                result.put("state", "requested");
                call.resolve(result);
            } else new Thread(() -> readUsbSample(call, usb, device), "scanner-usb-diagnostics").start();
        } catch (RuntimeException error) {
            call.reject("Не вдалося перевірити доступ до USB-пристрою.");
        }
    }

    private void readUsbSample(PluginCall call, UsbManager usb, UsbDevice device) {
        UsbDeviceConnection connection = null;
        JSObject result = new JSObject();
        try {
            connection = usb.openDevice(device);
            result.put("state", connection == null ? "unavailable" : "opened");
            if (connection != null) {
                for (int index = 0; index < device.getInterfaceCount(); index++) {
                    UsbInterface iface = device.getInterface(index);
                    if (iface.getInterfaceClass() != UsbConstants.USB_CLASS_CDC_DATA) continue;
                    for (int e = 0; e < iface.getEndpointCount(); e++) {
                        UsbEndpoint endpoint = iface.getEndpoint(e);
                        if (endpoint.getDirection() != UsbConstants.USB_DIR_IN ||
                                endpoint.getType() != UsbConstants.USB_ENDPOINT_XFER_BULK) continue;
                        if (!connection.claimInterface(iface, false)) {
                            result.put("state", "occupied");
                        } else {
                            byte[] buffer = new byte[256];
                            try {
                                int count = connection.bulkTransfer(endpoint, buffer, buffer.length, 5000);
                                result.put("state", count > 0 ? "sample" : "noSample");
                                if (count > 0) {
                                    result.put("byteCount", count);
                                    result.put("sample", new String(buffer, 0, count, java.nio.charset.StandardCharsets.UTF_8));
                                }
                            } finally {
                                connection.releaseInterface(iface);
                            }
                        }
                        call.resolve(result);
                        return;
                    }
                }
            }
            call.resolve(result);
        } catch (RuntimeException error) {
            call.reject("Не вдалося прочитати пробні дані USB.");
        } finally {
            if (connection != null) connection.close();
        }
    }

    @PluginMethod
    public void startIntentTest(PluginCall call) {
        String action = call.getString("action", "");
        String extra = call.getString("extra", "");
        if (!validName(action) || !validName(extra) || action.startsWith("android.")) {
            call.reject("Вкажіть дію Intent та ключ штрихкоду з налаштувань сканера.");
            return;
        }
        main.post(() -> {
            stopListening();
            BroadcastReceiver candidate = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (!action.equals(intent.getAction())) return;
                    String code = intent.getStringExtra(extra);
                    if (code == null && "scan.rcv.message".equals(action) && "barocode".equals(extra)) {
                        byte[] bytes = intent.getByteArrayExtra(extra);
                        if (bytes != null) {
                            int length = intent.getIntExtra("length", bytes.length);
                            if (length > 0 && length <= bytes.length) {
                                code = new String(bytes, 0, Math.min(length, 4096), java.nio.charset.StandardCharsets.UTF_8);
                            }
                        }
                    }
                    JSObject result = new JSObject();
                    result.put("action", action);
                    result.put("code", code == null ? "" : code.substring(0, Math.min(code.length(), 4096)));
                    // Диагностическое событие не участвует в приёмке.
                    notifyListeners("intentSample", result);
                }
            };
            try {
                IntentFilter filter = new IntentFilter(action);
                if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(candidate, filter, Context.RECEIVER_EXPORTED);
                else getContext().registerReceiver(candidate, filter);
                receiver = candidate;
                main.postDelayed(expiry, 60_000);
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Не вдалося запустити тест Intent.");
            }
        });
    }

    @PluginMethod
    public void stopIntentTest(PluginCall call) {
        main.post(() -> {
            stopListening();
            call.resolve();
        });
    }

    private static boolean validName(String value) {
        return value != null && value.matches("[A-Za-z0-9_.-]{1,160}");
    }

    private void stopListening() {
        main.removeCallbacks(expiry);
        if (receiver != null) {
            getContext().unregisterReceiver(receiver);
            receiver = null;
        }
    }

    @Override
    protected void handleOnPause() {
        keyTestUntil = 0;
        stopListening();
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        stopListening();
        super.handleOnDestroy();
    }
}
