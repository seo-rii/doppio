// Generated from public TIFF metadata by ci/TiffTagTables.java.
package javax.imageio.plugins.tiff;

import java.util.ArrayList;

public final class GeoTIFFTagSet extends TIFFTagSet {
    public static final int TAG_GEO_ASCII_PARAMS = 34737;
    public static final int TAG_GEO_DOUBLE_PARAMS = 34736;
    public static final int TAG_GEO_KEY_DIRECTORY = 34735;
    public static final int TAG_MODEL_PIXEL_SCALE = 33550;
    public static final int TAG_MODEL_TIE_POINT = 33922;
    public static final int TAG_MODEL_TRANSFORMATION = 34264;

    private static final GeoTIFFTagSet INSTANCE = new GeoTIFFTagSet();

    public static synchronized GeoTIFFTagSet getInstance() {
        return INSTANCE;
    }

    private GeoTIFFTagSet() {
        super(tags());
    }

    private static ArrayList<TIFFTag> tags() {
        ArrayList<TIFFTag> tags = new ArrayList<>();
        tags.add(new TIFFTag("ModelPixelScaleTag", 33550, 0x1000, -1));
        tags.add(new TIFFTag("ModelTiepointTag", 33922, 0x1000, -1));
        tags.add(new TIFFTag("ModelTransformationTag", 34264, 0x1000, -1));
        tags.add(new TIFFTag("GeoKeyDirectoryTag", 34735, 0x8, -1));
        tags.add(new TIFFTag("GeoDoubleParamsTag", 34736, 0x1000, -1));
        tags.add(new TIFFTag("GeoAsciiParamsTag", 34737, 0x4, -1));
        return tags;
    }
}
