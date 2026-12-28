package javax.imageio.plugins.tiff;

import java.util.Objects;
import java.util.TreeMap;

public class TIFFTag {
    public static final int TIFF_BYTE = 1;
    public static final int TIFF_ASCII = 2;
    public static final int TIFF_SHORT = 3;
    public static final int TIFF_LONG = 4;
    public static final int TIFF_RATIONAL = 5;
    public static final int TIFF_SBYTE = 6;
    public static final int TIFF_UNDEFINED = 7;
    public static final int TIFF_SSHORT = 8;
    public static final int TIFF_SLONG = 9;
    public static final int TIFF_SRATIONAL = 10;
    public static final int TIFF_FLOAT = 11;
    public static final int TIFF_DOUBLE = 12;
    public static final int TIFF_IFD_POINTER = 13;
    public static final int MIN_DATATYPE = TIFF_BYTE;
    public static final int MAX_DATATYPE = TIFF_IFD_POINTER;
    public static final String UNKNOWN_TAG_NAME = "UnknownTag";
    private static final int[] WIDTHS = {0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4};

    private final String name;
    private final int number;
    private final int mask;
    private final int count;
    private TIFFTagSet pointers;
    private TreeMap<Integer, String> values;

    public TIFFTag(String name, int number, int dataTypes, int count) {
        this.name = Objects.requireNonNull(name);
        if (number < 0 || dataTypes < 0 || dataTypes >= (1 << (MAX_DATATYPE + 1))) {
            throw new IllegalArgumentException();
        }
        this.number = number;
        mask = dataTypes;
        this.count = count;
    }

    public TIFFTag(String name, int number, TIFFTagSet tagSet) {
        this(name, number, (1 << TIFF_LONG) | (1 << TIFF_IFD_POINTER), 1);
        pointers = Objects.requireNonNull(tagSet);
    }

    public TIFFTag(String name, int number, int dataTypes) {
        this(name, number, dataTypes, -1);
    }

    public static int getSizeOfType(int type) {
        if (type < MIN_DATATYPE || type > MAX_DATATYPE) throw new IllegalArgumentException();
        return WIDTHS[type];
    }

    public String getName() { return name; }
    public int getNumber() { return number; }
    public int getDataTypes() { return mask; }
    public int getCount() { return count; }

    public boolean isDataTypeOK(int type) {
        getSizeOfType(type);
        return (mask & (1 << type)) != 0;
    }

    public TIFFTagSet getTagSet() { return pointers; }
    public boolean isIFDPointer() { return isDataTypeOK(TIFF_IFD_POINTER); }
    public boolean hasValueNames() { return values != null; }

    protected void addValueName(int value, String name) {
        if (values == null) values = new TreeMap<>();
        values.put(value, name);
    }

    public String getValueName(int value) {
        return values == null ? null : values.get(value);
    }

    public int[] getNamedValues() {
        if (values == null) return null;
        int[] keys = new int[values.size()];
        int index = 0;
        for (int key : values.keySet()) keys[index++] = key;
        return keys;
    }
}
