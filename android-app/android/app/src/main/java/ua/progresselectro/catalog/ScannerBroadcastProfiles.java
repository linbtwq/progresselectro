package ua.progresselectro.catalog;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

final class ScannerBroadcastProfiles {
    static final String UROVO_ACTION = "android.intent.ACTION_DECODE_DATA";
    static final String DATALOGIC_CATEGORY = "com.datalogic.decodewedge.decode_category";

    private ScannerBroadcastProfiles() {}

    static boolean validAction(String action) {
        return validName(action) && (!action.startsWith("android.") || UROVO_ACTION.equals(action));
    }

    static boolean validName(String value) {
        return value != null && value.matches("[A-Za-z0-9_.-]{1,160}");
    }

    static Map<String, String> channels(String device, boolean automatic, String action, String extra) {
        Map<String, String> channels = new LinkedHashMap<>();
        if (automatic) {
            // The generic profile is used by the physical T80S and other Lecom devices.
            channels.put("scan.rcv.message", "barocode");
            String name = device.toLowerCase(Locale.ROOT);
            if (name.contains("datalogic")) {
                channels.put("com.datalogic.decodewedge.decode_action", "com.datalogic.decode.intentwedge.barcode_string");
            }
            if (name.contains("urovo")) {
                channels.put(UROVO_ACTION, "barcode_string");
            }
            if (name.contains("zebra") || name.contains("symbol")) {
                // DataWedge requires an Intent Output action configured in its app profile.
                channels.put("ua.progresselectro.catalog.SCAN", "com.symbol.datawedge.data_string");
            }
            if (name.contains("honeywell")) {
                // Receive an existing app profile. Do not claim the scanner or replace its settings.
                channels.put("com.honeywell.aidc.action.ACTION_BARCODE_READ_EVENT", "data");
            }
        }
        if (validAction(action) && validName(extra)) channels.put(action, extra);
        return channels;
    }
}
