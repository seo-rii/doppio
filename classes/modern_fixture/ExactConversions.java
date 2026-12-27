package classes.modern_test;

import static java.lang.runtime.ExactConversionsSupport.*;

public final class ExactConversions {
    private static int count, hash = 1;

    private static void record(boolean... results) {
        for (boolean value : results) {
            count++;
            hash = 31 * hash + (value ? 1 : 0);
        }
    }

    public static void main(String[] args) {
        for (long x : new long[]{Long.MIN_VALUE, Long.MIN_VALUE + 1, Integer.MIN_VALUE, -32769,
                -32768, -129, -128, -1, 0, 1, 127, 128, 255, 32767, 65535, 65536,
                16777216, 16777217, Integer.MAX_VALUE, 1L << 53, (1L << 53) + 1, Long.MAX_VALUE}) {
            int n = (int)x;
            record(isIntToByteExact(n), isIntToShortExact(n), isIntToCharExact(n), isIntToFloatExact(n),
                isLongToByteExact(x), isLongToShortExact(x), isLongToCharExact(x), isLongToIntExact(x),
                isLongToFloatExact(x), isLongToDoubleExact(x));
        }
        for (double x : new double[]{Double.NaN, Double.NEGATIVE_INFINITY, -0x1p63, -0x1p31, -32768,
                -128, -0.25, -0d, 0d, Double.MIN_VALUE, 0.25, 127, 128, 32767, 65535, 65536,
                16777217, 0x1p31, 0x1p63, Double.POSITIVE_INFINITY, Double.MAX_VALUE}) {
            float f = (float)x;
            record(isFloatToByteExact(f), isFloatToShortExact(f), isFloatToCharExact(f),
                isFloatToIntExact(f), isFloatToLongExact(f), isDoubleToByteExact(x), isDoubleToShortExact(x),
                isDoubleToCharExact(x), isDoubleToIntExact(x), isDoubleToLongExact(x), isDoubleToFloatExact(x));
        }
        System.out.println("CONVERSIONS|checks=" + count + "|bits=" + hash);
    }
}
