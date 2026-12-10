package ua.progresselectro.catalog;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.File;
import java.nio.file.Files;
import java.net.URI;
import java.security.MessageDigest;

public class UpdateRulesTest {
    @Test public void rejectsChangedHostsAndHttp() throws Exception {
        UpdateRules.checkUrl(new URI("https://github.com/linbtwq/progresselectro"));
        UpdateRules.checkUrl(new URI("https://release-assets.githubusercontent.com/file"));
        for(String address:new String[]{"http://github.com/file","https://github.com.evil.test/file","https://user@github.com/file","https://github.com:444/file"}) {
            assertThrows(Exception.class,()->UpdateRules.checkUrl(new URI(address)));
        }
    }
    @Test public void verifiesBytesAndRejectsCorruption() throws Exception {
        File file=File.createTempFile("apk-test",".apk");
        try {
            byte[] bytes={1,2,3,4}; Files.write(file.toPath(),bytes);
            String hash=UpdateRules.hex(MessageDigest.getInstance("SHA-256").digest(bytes));
            UpdateRules.verifyFile(file,4,hash);
            assertThrows(Exception.class,()->UpdateRules.verifyFile(file,3,hash));
            Files.write(file.toPath(),new byte[]{1,2,3,5});
            assertThrows(Exception.class,()->UpdateRules.verifyFile(file,4,hash));
        } finally { file.delete(); }
    }
    @Test public void validatesVersionHashAndSize() throws Exception {
        String hash="a".repeat(64);
        UpdateRules.checkDownload(102,101,hash,5000000);
        assertThrows(Exception.class,()->UpdateRules.checkDownload(101,101,hash,1));
        assertThrows(Exception.class,()->UpdateRules.checkDownload(102,101,"bad",1));
        assertThrows(Exception.class,()->UpdateRules.checkDownload(102,101,hash,0));
        assertThrows(Exception.class,()->UpdateRules.checkDownload(102,101,hash,200L*1024*1024));
    }
}
