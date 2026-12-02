package ua.progresselectro.catalog;

import android.content.Intent;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "AppFiles")
public class AppFilesPlugin extends Plugin {
    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name", "ProgresElectro.txt");
        String text = call.getString("text", "");
        String mime = call.getString("mime", "text/plain");
        if (!name.matches("[A-Za-z0-9._-]{1,100}") || (!mime.equals("text/plain") && !mime.equals("application/json"))) {
            call.reject("Invalid file"); return;
        }
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > 5 * 1024 * 1024) { call.reject("File too large"); return; }
        try {
            File directory = new File(getContext().getCacheDir(), "exports");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new java.io.IOException("Export directory");
            File file = new File(directory, System.currentTimeMillis() + "-" + name);
            try (FileOutputStream output = new FileOutputStream(file)) { output.write(bytes); }
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_STREAM, FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().runOnUiThread(() -> {
                try { getActivity().startActivity(Intent.createChooser(intent, "Зберегти або поділитися")); call.resolve(); }
                catch (Exception error) { call.reject("Unable to share file", error); }
            });
        } catch (Exception error) { call.reject("Unable to export file", error); }
    }
}
