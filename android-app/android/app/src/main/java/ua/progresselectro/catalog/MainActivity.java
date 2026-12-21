package ua.progresselectro.catalog;

import android.os.Bundle;
import android.view.KeyEvent;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(GoodsPhotoPlugin.class);
        registerPlugin(AppFilesPlugin.class);
        registerPlugin(ScannerDiagnosticsPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        PluginHandle handle = bridge == null ? null : bridge.getPlugin("ScannerDiagnostics");
        if (handle != null && handle.getInstance() instanceof ScannerDiagnosticsPlugin) {
            ((ScannerDiagnosticsPlugin) handle.getInstance()).observeKey(event);
        }
        return super.dispatchKeyEvent(event);
    }
}
