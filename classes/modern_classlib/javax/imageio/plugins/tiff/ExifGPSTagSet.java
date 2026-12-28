// Generated from public TIFF metadata by ci/TiffTagTables.java.
package javax.imageio.plugins.tiff;

import java.util.ArrayList;

public final class ExifGPSTagSet extends TIFFTagSet {
    public static final int ALTITUDE_REF_SEA_LEVEL = 0;
    public static final int ALTITUDE_REF_SEA_LEVEL_REFERENCE = 1;
    public static final String DEST_DISTANCE_REF_KILOMETERS = "K";
    public static final String DEST_DISTANCE_REF_KNOTS = "N";
    public static final String DEST_DISTANCE_REF_MILES = "M";
    public static final int DIFFERENTIAL_CORRECTION_APPLIED = 1;
    public static final int DIFFERENTIAL_CORRECTION_NONE = 0;
    public static final String DIRECTION_REF_MAGNETIC = "M";
    public static final String DIRECTION_REF_TRUE = "T";
    public static final String GPS_VERSION_2_2 = "2200";
    public static final String LATITUDE_REF_NORTH = "N";
    public static final String LATITUDE_REF_SOUTH = "S";
    public static final String LONGITUDE_REF_EAST = "E";
    public static final String LONGITUDE_REF_WEST = "W";
    public static final String MEASURE_MODE_2D = "2";
    public static final String MEASURE_MODE_3D = "3";
    public static final String SPEED_REF_KILOMETERS_PER_HOUR = "K";
    public static final String SPEED_REF_KNOTS = "N";
    public static final String SPEED_REF_MILES_PER_HOUR = "M";
    public static final String STATUS_MEASUREMENT_INTEROPERABILITY = "V";
    public static final String STATUS_MEASUREMENT_IN_PROGRESS = "A";
    public static final int TAG_GPS_ALTITUDE = 6;
    public static final int TAG_GPS_ALTITUDE_REF = 5;
    public static final int TAG_GPS_AREA_INFORMATION = 28;
    public static final int TAG_GPS_DATE_STAMP = 29;
    public static final int TAG_GPS_DEST_BEARING = 24;
    public static final int TAG_GPS_DEST_BEARING_REF = 23;
    public static final int TAG_GPS_DEST_DISTANCE = 26;
    public static final int TAG_GPS_DEST_DISTANCE_REF = 25;
    public static final int TAG_GPS_DEST_LATITUDE = 20;
    public static final int TAG_GPS_DEST_LATITUDE_REF = 19;
    public static final int TAG_GPS_DEST_LONGITUDE = 22;
    public static final int TAG_GPS_DEST_LONGITUDE_REF = 21;
    public static final int TAG_GPS_DIFFERENTIAL = 30;
    public static final int TAG_GPS_DOP = 11;
    public static final int TAG_GPS_IMG_DIRECTION = 17;
    public static final int TAG_GPS_IMG_DIRECTION_REF = 16;
    public static final int TAG_GPS_LATITUDE = 2;
    public static final int TAG_GPS_LATITUDE_REF = 1;
    public static final int TAG_GPS_LONGITUDE = 4;
    public static final int TAG_GPS_LONGITUDE_REF = 3;
    public static final int TAG_GPS_MAP_DATUM = 18;
    public static final int TAG_GPS_MEASURE_MODE = 10;
    public static final int TAG_GPS_PROCESSING_METHOD = 27;
    public static final int TAG_GPS_SATELLITES = 8;
    public static final int TAG_GPS_SPEED = 13;
    public static final int TAG_GPS_SPEED_REF = 12;
    public static final int TAG_GPS_STATUS = 9;
    public static final int TAG_GPS_TIME_STAMP = 7;
    public static final int TAG_GPS_TRACK = 15;
    public static final int TAG_GPS_TRACK_REF = 14;
    public static final int TAG_GPS_VERSION_ID = 0;

    private static final ExifGPSTagSet INSTANCE = new ExifGPSTagSet();

    public static synchronized ExifGPSTagSet getInstance() {
        return INSTANCE;
    }

    private ExifGPSTagSet() {
        super(tags());
    }

    private static ArrayList<TIFFTag> tags() {
        ArrayList<TIFFTag> tags = new ArrayList<>();
        tags.add(new TIFFTag("GPSVersionID", 0, 0x2, -1));
        tags.add(new TIFFTag("GPSLatitudeRef", 1, 0x4, -1));
        tags.add(new TIFFTag("GPSLatitude", 2, 0x20, -1));
        tags.add(new TIFFTag("GPSLongitudeRef", 3, 0x4, -1));
        tags.add(new TIFFTag("GPSLongitude", 4, 0x20, -1));
        TIFFTag tag5 = new TIFFTag("GPSAltitudeRef", 5, 0x2, -1);
        tag5.addValueName(0, "Sea level");
        tag5.addValueName(1, "Sea level reference (negative value)");
        tags.add(tag5);
        tags.add(new TIFFTag("GPSAltitude", 6, 0x20, -1));
        tags.add(new TIFFTag("GPSTimeStamp", 7, 0x20, -1));
        tags.add(new TIFFTag("GPSSatellites", 8, 0x4, -1));
        tags.add(new TIFFTag("GPSStatus", 9, 0x4, -1));
        tags.add(new TIFFTag("GPSMeasureMode", 10, 0x4, -1));
        tags.add(new TIFFTag("GPSDOP", 11, 0x20, -1));
        tags.add(new TIFFTag("GPSSpeedRef", 12, 0x4, -1));
        tags.add(new TIFFTag("GPSSpeed", 13, 0x20, -1));
        tags.add(new TIFFTag("GPSTrackRef", 14, 0x4, -1));
        tags.add(new TIFFTag("GPSTrack", 15, 0x20, -1));
        tags.add(new TIFFTag("GPSImgDirectionRef", 16, 0x4, -1));
        tags.add(new TIFFTag("GPSImgDirection", 17, 0x20, -1));
        tags.add(new TIFFTag("GPSMapDatum", 18, 0x4, -1));
        tags.add(new TIFFTag("GPSDestLatitudeRef", 19, 0x4, -1));
        tags.add(new TIFFTag("GPSDestLatitude", 20, 0x20, -1));
        tags.add(new TIFFTag("GPSDestLongitudeRef", 21, 0x4, -1));
        tags.add(new TIFFTag("GPSDestLongitude", 22, 0x20, -1));
        tags.add(new TIFFTag("GPSDestBearingRef", 23, 0x4, -1));
        tags.add(new TIFFTag("GPSDestBearing", 24, 0x20, -1));
        tags.add(new TIFFTag("GPSDestDistanceRef", 25, 0x4, -1));
        tags.add(new TIFFTag("GPSDestDistance", 26, 0x20, -1));
        tags.add(new TIFFTag("GPSProcessingMethod", 27, 0x80, -1));
        tags.add(new TIFFTag("GPSAreaInformation", 28, 0x80, -1));
        tags.add(new TIFFTag("GPSDateStamp", 29, 0x4, -1));
        TIFFTag tag30 = new TIFFTag("GPSDifferential", 30, 0x8, -1);
        tag30.addValueName(0, "Measurement without differential correction");
        tag30.addValueName(1, "Differential correction applied");
        tags.add(tag30);
        return tags;
    }
}
