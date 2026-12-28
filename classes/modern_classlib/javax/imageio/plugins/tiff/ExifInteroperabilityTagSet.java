// Generated from public TIFF metadata by ci/TiffTagTables.java.
package javax.imageio.plugins.tiff;

import java.util.ArrayList;

public final class ExifInteroperabilityTagSet extends TIFFTagSet {
    public static final String INTEROPERABILITY_INDEX_R98 = "R98";
    public static final String INTEROPERABILITY_INDEX_THM = "THM";
    public static final int TAG_INTEROPERABILITY_INDEX = 1;

    private static final ExifInteroperabilityTagSet INSTANCE = new ExifInteroperabilityTagSet();

    public static synchronized ExifInteroperabilityTagSet getInstance() {
        return INSTANCE;
    }

    private ExifInteroperabilityTagSet() {
        super(tags());
    }

    private static ArrayList<TIFFTag> tags() {
        ArrayList<TIFFTag> tags = new ArrayList<>();
        tags.add(new TIFFTag("InteroperabilityIndex", 1, 0x4, -1));
        return tags;
    }
}
