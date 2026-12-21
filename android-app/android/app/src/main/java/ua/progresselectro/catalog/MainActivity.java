package ua.progresselectro.catalog;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(GoodsPhotoPlugin.class);
        registerPlugin(AppFilesPlugin.class);
        registerPlugin(ScannerDiagnosticsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
