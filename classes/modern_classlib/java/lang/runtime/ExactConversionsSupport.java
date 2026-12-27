package java.lang.runtime;

/** Exact primitive conversions. Range checks precede casts to avoid
 * accepting saturated MAX_VALUE on a round trip through floating point. */
public final class ExactConversionsSupport {
    private ExactConversionsSupport() {}

    public static boolean isIntToByteExact(int n) { return (byte)n == n; }
    public static boolean isIntToShortExact(int n) { return (short)n == n; }
    public static boolean isIntToCharExact(int n) { return (char)n == n; }
    public static boolean isIntToFloatExact(int n) { return (long)(float)n == n; }

    public static boolean isLongToByteExact(long n) { return (byte)n == n; }
    public static boolean isLongToShortExact(long n) { return (short)n == n; }
    public static boolean isLongToCharExact(long n) { return (char)n == n; }
    public static boolean isLongToIntExact(long n) { return (int)n == n; }
    public static boolean isLongToFloatExact(long n) { return bits(n) <= 24; }
    public static boolean isLongToDoubleExact(long n) { return bits(n) <= 53; }

    private static int bits(long n) {
        if (n == 0) return 0;
        return 64 - Long.numberOfLeadingZeros(n < 0 ? -n : n) - Long.numberOfTrailingZeros(n);
    }

    public static boolean isFloatToByteExact(float n) { return isDoubleToByteExact(n); }
    public static boolean isFloatToShortExact(float n) { return isDoubleToShortExact(n); }
    public static boolean isFloatToCharExact(float n) { return isDoubleToCharExact(n); }
    public static boolean isFloatToIntExact(float n) { return isDoubleToIntExact(n); }
    public static boolean isFloatToLongExact(float n) { return isDoubleToLongExact(n); }

    private static boolean integral(double n, double min, double limit) {
        return n >= min && n < limit && n == (long)n && Double.doubleToRawLongBits(n) != Long.MIN_VALUE;
    }

    public static boolean isDoubleToByteExact(double n) { return integral(n, -128, 128); }
    public static boolean isDoubleToShortExact(double n) { return integral(n, -32768, 32768); }
    public static boolean isDoubleToCharExact(double n) { return integral(n, 0, 65536); }
    public static boolean isDoubleToIntExact(double n) { return integral(n, -0x1p31, 0x1p31); }
    public static boolean isDoubleToLongExact(double n) { return integral(n, -0x1p63, 0x1p63); }
    public static boolean isDoubleToFloatExact(double n) { return (float)n == n || Double.isNaN(n); }
}
