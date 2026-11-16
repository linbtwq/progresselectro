package ua.progresselectro.catalog;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    @PluginMethod
    public void getVersion(PluginCall call) {
        JSObject result = new JSObject();
        result.put("versionCode", BuildConfig.VERSION_CODE);
        call.resolve(result);
    }

    @PluginMethod
    public void download(PluginCall call) {
        Integer version = call.getInt("versionCode");
        if (version == null || version <= BuildConfig.VERSION_CODE) {
            call.reject("Invalid update version");
            return;
        }
        Uri apk = Uri.parse("https://github.com/linbtwq/progresselectro/releases/download/android-" + version + "/ProgresElectro.apk");
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, apk));
                call.resolve();
            } catch (ActivityNotFoundException error) {
                call.reject("No browser available", error);
            }
        });
    }
}
