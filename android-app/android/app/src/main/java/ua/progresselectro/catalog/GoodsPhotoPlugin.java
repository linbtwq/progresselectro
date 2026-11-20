package ua.progresselectro.catalog;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "GoodsPhoto")
public class GoodsPhotoPlugin extends Plugin {
    @PluginMethod
    public void upload(PluginCall call) {
        HttpURLConnection connection = null;
        try {
            String type = call.getString("contentType", "");
            String encoded = call.getString("data", "");
            if ((!type.equals("image/jpeg") && !type.equals("image/png")) || encoded.length() > 1398104) {
                call.reject("Invalid photo");
                return;
            }
            byte[] data = Base64.decode(encoded, Base64.DEFAULT);
            if (data.length == 0 || data.length > 1048576) {
                call.reject("Invalid photo size");
                return;
            }
            URL url = new URL(call.getString("url", ""));
            connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", type);
            connection.setRequestProperty("X-User-Code", call.getString("userCode", ""));
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(data.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(data);
            }
            int status = connection.getResponseCode();
            JSObject result = new JSObject();
            result.put("status", status);
            try (InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                ByteArrayOutputStream response = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int count;
                while (input != null && response.size() < 65536 && (count = input.read(buffer)) != -1) {
                    response.write(buffer, 0, count);
                }
                result.put("body", response.toString("UTF-8"));
            }
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Photo upload failed", error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
