// Generated from public TIFF metadata by ci/TiffTagTables.java.
package javax.imageio.plugins.tiff;

import java.util.ArrayList;

public final class FaxTIFFTagSet extends TIFFTagSet {
    public static final int CLEAN_FAX_DATA_ERRORS_CORRECTED = 1;
    public static final int CLEAN_FAX_DATA_ERRORS_UNCORRECTED = 2;
    public static final int CLEAN_FAX_DATA_NO_ERRORS = 0;
    public static final int TAG_BAD_FAX_LINES = 326;
    public static final int TAG_CLEAN_FAX_DATA = 327;
    public static final int TAG_CONSECUTIVE_BAD_LINES = 328;

    private static final FaxTIFFTagSet INSTANCE = new FaxTIFFTagSet();

    public static synchronized FaxTIFFTagSet getInstance() {
        return INSTANCE;
    }

    private FaxTIFFTagSet() {
        super(tags());
    }

    private static ArrayList<TIFFTag> tags() {
        ArrayList<TIFFTag> tags = new ArrayList<>();
        tags.add(new TIFFTag("BadFaxLines", 326, 0x18, 1));
        TIFFTag tag327 = new TIFFTag("CleanFaxData", 327, 0x8, 1);
        tag327.addValueName(0, "No errors");
        tag327.addValueName(1, "Errors corrected");
        tag327.addValueName(2, "Errors uncorrected");
        tags.add(tag327);
        tags.add(new TIFFTag("ConsecutiveBadFaxLines", 328, 0x18, 1));
        return tags;
    }
}
