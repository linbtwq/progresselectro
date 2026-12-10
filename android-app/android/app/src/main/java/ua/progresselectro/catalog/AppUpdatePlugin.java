package ua.progresselectro.catalog;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private SharedPreferences saved;
    private SharedPreferences descriptions;
    private DownloadManager manager;

    @Override public void load() {
        saved = getContext().getSharedPreferences("app-update", Context.MODE_PRIVATE);
        descriptions = getContext().getSharedPreferences("app-update-description", Context.MODE_PRIVATE);
        manager = (DownloadManager)getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }
    @PluginMethod public void getVersion(PluginCall call) {
        JSObject result = new JSObject();
        result.put("versionCode", BuildConfig.VERSION_CODE); result.put("versionName", BuildConfig.VERSION_NAME);
        call.resolve(result);
    }
    @PluginMethod public void getReleaseInfo(PluginCall call) {
        worker.execute(() -> {
            try {
                long version = newerVersion(call);
                URL url = new URL(UpdateRules.releaseUrl(version, "update-info.json"));
                for (int redirects=0; redirects<=5; redirects++) {
                    UpdateRules.checkUrl(url.toURI());
                    HttpURLConnection connection = (HttpURLConnection)url.openConnection();
                    try {
                        connection.setInstanceFollowRedirects(false);
                        connection.setConnectTimeout(15000); connection.setReadTimeout(15000);
                        int status = connection.getResponseCode();
                        if (status>=300 && status<400) {
                            String location = connection.getHeaderField("Location");
                            if (location==null) throw new Exception("Не вдалося прочитати опис оновлення");
                            url = new URL(url, location); continue;
                        }
                        if (status!=200) throw new Exception("Не вдалося прочитати опис оновлення");
                        ByteArrayOutputStream output = new ByteArrayOutputStream();
                        try (InputStream input=connection.getInputStream()) {
                            byte[] buffer=new byte[8192]; int count;
                            while ((count=input.read(buffer))!=-1) {
                                if (output.size()+count>524288) throw new Exception("Завеликий опис оновлення");
                                output.write(buffer,0,count);
                            }
                        }
                        JSObject info = new JSObject(output.toString("UTF-8"));
                        if (info.getLong("versionCode") != version) throw new Exception("Опис не відповідає версії оновлення");
                        descriptions.edit().putString("info", info.toString()).apply();
                        call.resolve(info); return;
                    } finally { connection.disconnect(); }
                }
                throw new Exception("Забагато перенаправлень сервера оновлень");
            } catch (Exception error) { call.reject(error.getMessage()); }
        });
    }
    @PluginMethod public void getState(PluginCall call) {
        worker.execute(() -> { try { call.resolve(state()); } catch (Exception error) { call.reject(error.getMessage()); } });
    }
    @PluginMethod public void download(PluginCall call) {
        worker.execute(() -> {
            try {
                long version=newerVersion(call), size=UpdateRules.integerValue(call.getData().opt("size"));
                String digest=call.getString("sha256","").toLowerCase(java.util.Locale.ROOT);
                UpdateRules.checkDownload(version,BuildConfig.VERSION_CODE,digest,size);
                JSObject existing=state(); String status=existing.getString("status","idle");
                if (saved.getLong("version",0)==version && saved.getString("sha256","").equals(digest)
                        && (status.equals("ready") || status.equals("downloading"))) { call.resolve(existing); return; }
                if (status.equals("downloading")) throw new Exception("Завантаження вже триває");
                clearDownload();
                File destination=updateFile(version), directory=destination.getParentFile();
                if (!directory.exists() && !directory.mkdirs()) throw new Exception("Не вдалося зберегти оновлення");
                if (destination.exists() && !destination.delete()) throw new Exception("Не вдалося замінити файл оновлення");
                DownloadManager.Request request=new DownloadManager.Request(Uri.parse(UpdateRules.releaseUrl(version,"ProgresElectro.apk")))
                    .setTitle("Прогрес Електро — оновлення").setMimeType("application/vnd.android.package-archive")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setAllowedOverMetered(true).setDestinationInExternalFilesDir(getContext(),null,"updates/update-"+version+".apk");
                long id=manager.enqueue(request);
                if (!saved.edit().putLong("id",id).putLong("version",version).putLong("size",size)
                        .putString("sha256",digest).putString("versionName",call.getString("versionName",""))
                        .putBoolean("verified",false).commit()) {
                    manager.remove(id); throw new Exception("Не вдалося зберегти стан завантаження");
                }
                call.resolve(state());
            } catch (Exception error) { call.reject(error.getMessage()); }
        });
    }
    @PluginMethod public void cancel(PluginCall call) {
        worker.execute(() -> {
            try { clearDownload(); JSObject result=new JSObject(); result.put("status","idle"); call.resolve(result); }
            catch (Exception error) { call.reject(error.getMessage()); }
        });
    }
    @PluginMethod public void install(PluginCall call) {
        worker.execute(() -> {
            try {
                if (!state().getString("status","idle").equals("ready")) throw new Exception("Спочатку завантажте оновлення");
                verifyApk();
                getActivity().runOnUiThread(() -> {
                    try {
                        JSObject result=new JSObject();
                        if (Build.VERSION.SDK_INT>=26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                            saved.edit().putBoolean("awaitingPermission",true).apply();
                            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getContext().getPackageName())));
                            result.put("permissionRequired",true);
                        } else { openInstaller(); result.put("opened",true); }
                        call.resolve(result);
                    } catch (Exception error) { call.reject("Не вдалося відкрити встановлення. "+error.getMessage()); }
                });
            } catch (Exception error) { call.reject(error.getMessage()); }
        });
    }
    @Override protected void handleOnResume() {
        if (saved==null || !saved.getBoolean("awaitingPermission",false)) return;
        saved.edit().putBoolean("awaitingPermission",false).apply();
        if (Build.VERSION.SDK_INT>=26 && getContext().getPackageManager().canRequestPackageInstalls()) {
            worker.execute(() -> {
                try { verifyApk(); getActivity().runOnUiThread(() -> {
                    try { openInstaller(); } catch (Exception error) { notifyInstallError(); }
                }); } catch (Exception error) { notifyInstallError(); }
            });
        }
    }
    private void notifyInstallError() {
        JSObject result=new JSObject(); result.put("message","Натисніть «Встановити», щоб повторити"); notifyListeners("installError",result);
    }
    private long newerVersion(PluginCall call) throws Exception {
        long version=UpdateRules.integerValue(call.getData().opt("versionCode"));
        if (version<=BuildConfig.VERSION_CODE || version>Integer.MAX_VALUE) throw new Exception("Некоректна версія оновлення");
        return version;
    }
    private File updateFile(long version) throws Exception {
        File root=getContext().getExternalFilesDir(null);
        if (root==null) throw new Exception("Пам’ять для оновлення недоступна");
        return new File(root,"updates/update-"+version+".apk");
    }
    private JSObject state() throws Exception {
        long id=saved.getLong("id",0), version=saved.getLong("version",0);
        JSObject result=new JSObject(); result.put("status","idle");
        if (id==0) return result;
        if (version<=BuildConfig.VERSION_CODE) { clearDownload(); return result; }
        result.put("versionCode",version); result.put("versionName",saved.getString("versionName",""));
        result.put("sha256", saved.getString("sha256", ""));
        try {
            JSObject info = new JSObject(descriptions.getString("info", "{}"));
            if (info.optLong("versionCode", 0L) == version) result.put("releaseInfo", info);
        } catch (Exception ignored) { }
        try (Cursor cursor=manager.query(new DownloadManager.Query().setFilterById(id))) {
            if (cursor==null || !cursor.moveToFirst()) return errorState(result,"Файл оновлення не знайдено. Скачайте його ще раз");
            int status=cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            long bytes=cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            result.put("downloaded",bytes); result.put("total",saved.getLong("size",0));
            if (status==DownloadManager.STATUS_SUCCESSFUL) {
                if (!saved.getBoolean("verified",false)) {
                    try { verifyApk(); saved.edit().putBoolean("verified",true).apply(); }
                    catch (Exception error) { return errorState(result,error.getMessage()); }
                } else if (!updateFile(version).isFile() || updateFile(version).length()!=saved.getLong("size",0)) {
                    return errorState(result,"Файл оновлення втрачено. Скачайте його ще раз");
                }
                result.put("status","ready"); result.put("progress",100);
            } else if (status==DownloadManager.STATUS_FAILED) {
                return errorState(result,"Не вдалося скачати оновлення. Перевірте інтернет і вільне місце");
            } else {
                result.put("status","downloading"); result.put("paused",status==DownloadManager.STATUS_PAUSED);
                long total = Math.max(1, saved.getLong("size", 1));
                int progress = (int)(bytes * 100 / total);
                result.put("progress", Math.min(99, Math.max(0, progress)));
            }
        }
        return result;
    }
    private JSObject errorState(JSObject result,String message) {
        result.put("status","error"); result.put("error",message); return result;
    }
    @SuppressWarnings("deprecation") private void verifyApk() throws Exception {
        long version=saved.getLong("version",0); File file=updateFile(version);
        UpdateRules.verifyFile(file,saved.getLong("size",0),saved.getString("sha256",""));
        PackageManager packages=getContext().getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate=packages.getPackageArchiveInfo(file.getAbsolutePath(),flags);
        PackageInfo installed=packages.getPackageInfo(getContext().getPackageName(),flags);
        if (candidate==null || !getContext().getPackageName().equals(candidate.packageName)) throw new Exception("Цей файл не є оновленням Прогрес Електро");
        long code=Build.VERSION.SDK_INT>=28 ? candidate.getLongVersionCode() : candidate.versionCode;
        if (code!=version || code<=BuildConfig.VERSION_CODE) throw new Exception("Версія APK не відповідає оновленню");
        Signature[] incoming=Build.VERSION.SDK_INT>=28 && candidate.signingInfo!=null ? candidate.signingInfo.getApkContentsSigners() : candidate.signatures;
        Signature[] current=Build.VERSION.SDK_INT>=28 && installed.signingInfo!=null ? installed.signingInfo.getApkContentsSigners() : installed.signatures;
        Set<String> expected=signers(current);
        if (expected.isEmpty() || !signers(incoming).equals(expected)) throw new Exception("Підпис оновлення не збігається. Файл не буде встановлено");
    }
    private Set<String> signers(Signature[] signatures) throws Exception {
        Set<String> result=new HashSet<>();
        if (signatures!=null) for (Signature signature:signatures) result.add(UpdateRules.hex(MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())));
        return result;
    }
    private void openInstaller() throws Exception {
        Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",updateFile(saved.getLong("version",0)));
        getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
    private void clearDownload() {
        long id=saved.getLong("id",0); if (id!=0) manager.remove(id); saved.edit().clear().commit();
    }
    @Override protected void handleOnDestroy() { worker.shutdown(); }
}
