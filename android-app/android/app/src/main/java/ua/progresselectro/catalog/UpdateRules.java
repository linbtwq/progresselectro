package ua.progresselectro.catalog;
import java.io.File;
import java.io.FileInputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Arrays;

final class UpdateRules {
    // Android JSON represents ordinary JS integers as Integer, larger ones as Long.
    static long integerValue(Object value) throws Exception {
        if (!(value instanceof Integer) && !(value instanceof Long))
            throw new Exception("Некоректні числові дані оновлення");
        return ((Number)value).longValue();
    }
    static String releaseUrl(long version,String name) {
        return "https://github.com/linbtwq/progresselectro/releases/download/android-"+version+"/"+name;
    }
    static void checkUrl(URI uri) throws Exception {
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getUserInfo()!=null || (uri.getPort()!=-1 && uri.getPort()!=443)
                || !Arrays.asList("github.com","release-assets.githubusercontent.com","objects.githubusercontent.com").contains(uri.getHost()))
            throw new Exception("Невідома адреса оновлення");
    }
    static void checkDownload(long version,long installed,String digest,long size) throws Exception {
        if (version<=installed || version>Integer.MAX_VALUE || !digest.matches("[0-9a-f]{64}") || size<1 || size>150L*1024*1024)
            throw new Exception("Некоректні дані оновлення");
    }
    static void verifyFile(File file,long size,String digest) throws Exception {
        if (!file.isFile() || file.length()!=size) throw new Exception("Оновлення скачалось не повністю. Спробуйте ще раз");
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try (FileInputStream input=new FileInputStream(file)) {
            byte[] buffer=new byte[65536]; int count;
            while ((count=input.read(buffer))!=-1) hash.update(buffer,0,count);
        }
        if (!hex(hash.digest()).equals(digest)) throw new Exception("Файл оновлення пошкоджений. Скачайте його ще раз");
    }
    static String hex(byte[] data) {
        StringBuilder result=new StringBuilder();
        for (byte value:data) result.append(String.format(java.util.Locale.ROOT,"%02x",value&255));
        return result.toString();
    }
}
