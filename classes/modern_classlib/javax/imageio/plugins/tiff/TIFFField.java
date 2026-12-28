package javax.imageio.plugins.tiff;

import static javax.imageio.plugins.tiff.TIFFTag.*;

import java.lang.reflect.Array;
import java.util.Objects;
import org.w3c.dom.Node;

public final class TIFFField implements Cloneable {
    private static final String[] NAMES = {null, "Byte", "Ascii", "Short", "Long", "Rational",
            "SByte", "Undefined", "SShort", "SLong", "SRational", "Float", "Double", "IFDPointer"};

    private final TIFFTag tag;
    private final int type;
    private final int count;
    private Object data;
    private TIFFDirectory directory;

    public TIFFField(TIFFTag tag, int type, int count, Object data) {
        this.tag = Objects.requireNonNull(tag);
        if (!tag.isDataTypeOK(type)) throw new IllegalArgumentException();
        checkCount(type, count);
        this.type = type;
        this.count = count;
        this.data = Objects.requireNonNull(data);
        if (!hasExpectedType() || Array.getLength(data) != count) {
            throw new IllegalArgumentException("Invalid TIFF array type or length");
        }
        if (type == TIFF_LONG || type == TIFF_IFD_POINTER) {
            for (long n : getAsLongs()) checkUnsigned(n);
        } else if (type == TIFF_RATIONAL) {
            for (long[] pair : getAsRationals()) {
                if (pair.length != 2) throw new IllegalArgumentException();
                checkUnsigned(pair[0]);
                checkUnsigned(pair[1]);
            }
        } else if (type == TIFF_SRATIONAL) {
            for (int[] pair : getAsSRationals()) {
                if (pair.length != 2) throw new IllegalArgumentException();
            }
        }
    }

    private boolean hasExpectedType() {
        switch (type) {
            case TIFF_BYTE: case TIFF_SBYTE: case TIFF_UNDEFINED: return data instanceof byte[];
            case TIFF_ASCII: return data instanceof String[];
            case TIFF_SHORT: return data instanceof char[];
            case TIFF_LONG: case TIFF_IFD_POINTER: return data instanceof long[];
            case TIFF_RATIONAL: return data instanceof long[][];
            case TIFF_SSHORT: return data instanceof short[];
            case TIFF_SLONG: return data instanceof int[];
            case TIFF_SRATIONAL: return data instanceof int[][];
            case TIFF_FLOAT: return data instanceof float[];
            case TIFF_DOUBLE: return data instanceof double[];
            default: throw new IllegalArgumentException();
        }
    }

    private static void checkUnsigned(long value) {
        if (value < 0 || value > 0xffffffffL) throw new IllegalArgumentException();
    }

    private static void checkCount(int type, int count) {
        if (count < 0 || (type == TIFF_IFD_POINTER && count != 1) ||
                ((type == TIFF_RATIONAL || type == TIFF_SRATIONAL) && count == 0)) {
            throw new IllegalArgumentException();
        }
    }

    public TIFFField(TIFFTag tag, int type, int count) {
        this(tag, type, count, createArrayForType(type, count));
    }

    public TIFFField(TIFFTag tag, long value) {
        this(tag, value <= 65535 ? TIFF_SHORT : TIFF_LONG, 1,
                value <= 65535 ? (Object) new char[]{(char) value} : new long[]{value});
        checkUnsigned(value);
    }

    public TIFFField(TIFFTag tag, int type, long offset, TIFFDirectory directory) {
        this.tag = Objects.requireNonNull(tag);
        if (offset <= 0 || (type != TIFF_LONG && type != TIFF_IFD_POINTER) || !tag.isDataTypeOK(type)) {
            throw new IllegalArgumentException();
        }
        this.type = type;
        this.count = 1;
        this.data = new long[]{offset};
        this.directory = Objects.requireNonNull(directory);
    }

    public static TIFFField createFromMetadataNode(TIFFTagSet set, Node node) {
        return TiffMetadata.readField(set, node);
    }

    public Node getAsNativeNode() { return TiffMetadata.writeField(this); }

    public TIFFTag getTag() { return tag; }
    public int getTagNumber() { return tag.getNumber(); }
    public int getType() { return type; }
    public int getCount() { return count; }
    public Object getData() { return data; }
    public boolean hasDirectory() { return directory != null; }
    public TIFFDirectory getDirectory() { return directory; }

    public static String getTypeName(int type) {
        TIFFTag.getSizeOfType(type);
        return NAMES[type];
    }

    public static int getTypeByName(String name) {
        for (int i = MIN_DATATYPE; i <= MAX_DATATYPE; i++) if (name.equals(NAMES[i])) return i;
        return -1;
    }

    public static Object createArrayForType(int type, int count) {
        checkCount(type, count);
        switch (type) {
            case TIFF_BYTE: case TIFF_SBYTE: case TIFF_UNDEFINED: return new byte[count];
            case TIFF_ASCII: return new String[count];
            case TIFF_SHORT: return new char[count];
            case TIFF_LONG: case TIFF_IFD_POINTER: return new long[count];
            case TIFF_RATIONAL: return new long[count][2];
            case TIFF_SSHORT: return new short[count];
            case TIFF_SLONG: return new int[count];
            case TIFF_SRATIONAL: return new int[count][2];
            case TIFF_FLOAT: return new float[count];
            case TIFF_DOUBLE: return new double[count];
            default: throw new IllegalArgumentException();
        }
    }

    public boolean isIntegral() {
        return type <= TIFF_SLONG && type != TIFF_ASCII && type != TIFF_RATIONAL;
    }

    public byte[] getAsBytes() { return (byte[]) data; }
    public char[] getAsChars() { return (char[]) data; }
    public short[] getAsShorts() { return (short[]) data; }
    public long[] getAsLongs() { return (long[]) data; }
    public float[] getAsFloats() { return (float[]) data; }
    public double[] getAsDoubles() { return (double[]) data; }
    public int[][] getAsSRationals() { return (int[][]) data; }
    public long[][] getAsRationals() { return (long[][]) data; }
    public String getAsString(int index) { return ((String[]) data)[index]; }
    public int[] getAsSRational(int index) { return getAsSRationals()[index]; }
    public long[] getAsRational(int index) { return getAsRationals()[index]; }

    public int[] getAsInts() {
        if (data instanceof int[]) return (int[]) data;
        if (type != TIFF_SHORT && type != TIFF_SSHORT) throw new ClassCastException();
        int[] copy = new int[count];
        for (int i = 0; i < count; i++) copy[i] = getAsInt(i);
        return copy;
    }

    public int getAsInt(int index) {
        return isIntegral() || type == TIFF_IFD_POINTER ? (int) getAsLong(index) : (int) getAsDouble(index);
    }

    public long getAsLong(int index) {
        switch (type) {
            case TIFF_BYTE: case TIFF_UNDEFINED: return getAsBytes()[index] & 255;
            case TIFF_SBYTE: return getAsBytes()[index];
            case TIFF_SHORT: return getAsChars()[index];
            case TIFF_LONG: case TIFF_IFD_POINTER: return getAsLongs()[index];
            case TIFF_SSHORT: return getAsShorts()[index];
            case TIFF_SLONG: return getAsInts()[index];
            default: return (long) getAsDouble(index);
        }
    }

    public float getAsFloat(int index) { return (float) getAsDouble(index); }

    public double getAsDouble(int index) {
        switch (type) {
            case TIFF_ASCII: return Double.parseDouble(getAsString(index));
            case TIFF_FLOAT: return getAsFloats()[index];
            case TIFF_DOUBLE: return getAsDoubles()[index];
            case TIFF_RATIONAL:
                long[] unsigned = getAsRational(index);
                return (double) unsigned[0] / unsigned[1];
            case TIFF_SRATIONAL:
                int[] signed = getAsSRational(index);
                return (double) signed[0] / signed[1];
            default: return getAsLong(index);
        }
    }

    public String getValueAsString(int index) {
        switch (type) {
            case TIFF_ASCII: return getAsString(index);
            case TIFF_FLOAT: return Float.toString(getAsFloats()[index]);
            case TIFF_DOUBLE: return Double.toString(getAsDoubles()[index]);
            case TIFF_RATIONAL:
                long[] unsigned = getAsRational(index);
                return fraction(unsigned[0], unsigned[1]);
            case TIFF_SRATIONAL:
                int[] signed = getAsSRational(index);
                return fraction(signed[0], signed[1]);
            default: return Long.toString(getAsLong(index));
        }
    }

    private static String fraction(long numerator, long denominator) {
        if (denominator != 0 && numerator % denominator == 0) return (numerator / denominator) + "/1";
        return numerator + "/" + denominator;
    }

    public TIFFField clone() throws CloneNotSupportedException {
        TIFFField result = (TIFFField) super.clone();
        // Match Java array clone semantics, including shared rational pairs.
        result.data = Array.newInstance(data.getClass().getComponentType(), count);
        System.arraycopy(data, 0, result.data, 0, count);
        if (directory != null) result.directory = directory.clone();
        return result;
    }
}
