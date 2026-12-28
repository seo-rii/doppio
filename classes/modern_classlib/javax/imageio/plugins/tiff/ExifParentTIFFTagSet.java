// Generated from public TIFF metadata by ci/TiffTagTables.java.
package javax.imageio.plugins.tiff;

import java.util.ArrayList;

public final class ExifParentTIFFTagSet extends TIFFTagSet {
    public static final int TAG_EXIF_IFD_POINTER = 34665;
    public static final int TAG_GPS_INFO_IFD_POINTER = 34853;

    private static final ExifParentTIFFTagSet INSTANCE = new ExifParentTIFFTagSet();

    public static synchronized ExifParentTIFFTagSet getInstance() {
        return INSTANCE;
    }

    private ExifParentTIFFTagSet() {
        super(tags());
    }

    private static ArrayList<TIFFTag> tags() {
        ArrayList<TIFFTag> tags = new ArrayList<>();
        tags.add(new TIFFTag("ExifIFDPointer", 34665, ExifTIFFTagSet.getInstance()));
        tags.add(new TIFFTag("GPSInfoIFDPointer", 34853, ExifGPSTagSet.getInstance()));
        return tags;
    }
}
