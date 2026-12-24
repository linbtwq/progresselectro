package ua.progresselectro.catalog;

import org.junit.Test;

import static org.junit.Assert.*;

public class ScannerBroadcastProfilesTest {
    @Test
    public void automaticUsesDeviceProfileAndKeepsLocalScannerSupport() {
        assertEquals("barocode", ScannerBroadcastProfiles.channels("PDA T80S", true, "", "").get("scan.rcv.message"));
        assertEquals("barcode_string", ScannerBroadcastProfiles.channels("Urovo DT50", true, "", "")
                .get(ScannerBroadcastProfiles.UROVO_ACTION));
        assertEquals("com.datalogic.decode.intentwedge.barcode_string", ScannerBroadcastProfiles
                .channels("Datalogic Memor", true, "", "").get("com.datalogic.decodewedge.decode_action"));
        assertEquals("com.symbol.datawedge.data_string", ScannerBroadcastProfiles.channels("Zebra TC", true, "", "")
                .get("ua.progresselectro.catalog.SCAN"));
        assertEquals("data", ScannerBroadcastProfiles.channels("Honeywell CT", true, "", "")
                .get("com.honeywell.aidc.action.ACTION_BARCODE_READ_EVENT"));
    }

    @Test
    public void explicitChannelOverridesAutomaticProfileAndManualModeUsesOnlyItsAction() {
        assertEquals("local_code", ScannerBroadcastProfiles.channels("Urovo", true,
                ScannerBroadcastProfiles.UROVO_ACTION, "local_code").get(ScannerBroadcastProfiles.UROVO_ACTION));
        var channels = ScannerBroadcastProfiles.channels("Datalogic", false, "com.store.scan", "code");
        assertEquals(1, channels.size());
        assertEquals("code", channels.get("com.store.scan"));
        assertTrue(ScannerBroadcastProfiles.channels("Datalogic", false, "android.intent.action.VIEW", "code").isEmpty());
    }
}
