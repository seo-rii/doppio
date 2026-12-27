package java.lang;

final class DoppioMath {
  private static final long LONG_MASK = 0xffffffffL;

  private DoppioMath() {
  }

  static int ceilDiv(int x, int y) {
    int quotient = x / y;
    return (x ^ y) >= 0 && quotient * y != x ? quotient + 1 : quotient;
  }

  static long ceilDiv(long x, int y) {
    return ceilDiv(x, (long) y);
  }

  static long ceilDiv(long x, long y) {
    long quotient = x / y;
    return (x ^ y) >= 0 && quotient * y != x ? quotient + 1 : quotient;
  }

  static int ceilMod(int x, int y) {
    int remainder = x % y;
    return (x ^ y) >= 0 && remainder != 0 ? remainder - y : remainder;
  }

  static int ceilMod(long x, int y) {
    return (int) ceilMod(x, (long) y);
  }

  static long ceilMod(long x, long y) {
    long remainder = x % y;
    return (x ^ y) >= 0 && remainder != 0 ? remainder - y : remainder;
  }

  static int divideExact(int x, int y) {
    int quotient = x / y;
    if ((x & y & quotient) >= 0) {
      return quotient;
    }
    throw new ArithmeticException("integer overflow");
  }

  static long divideExact(long x, long y) {
    long quotient = x / y;
    if ((x & y & quotient) >= 0) {
      return quotient;
    }
    throw new ArithmeticException("long overflow");
  }

  static int floorDivExact(int x, int y) {
    int quotient = divideExact(x, y);
    return (x ^ y) < 0 && quotient * y != x ? quotient - 1 : quotient;
  }

  static long floorDivExact(long x, long y) {
    long quotient = divideExact(x, y);
    return (x ^ y) < 0 && quotient * y != x ? quotient - 1 : quotient;
  }

  static int ceilDivExact(int x, int y) {
    int quotient = divideExact(x, y);
    return (x ^ y) >= 0 && quotient * y != x ? quotient + 1 : quotient;
  }

  static long ceilDivExact(long x, long y) {
    long quotient = divideExact(x, y);
    return (x ^ y) >= 0 && quotient * y != x ? quotient + 1 : quotient;
  }

  static long multiplyFull(int x, int y) {
    return (long) x * (long) y;
  }

  static long multiplyHigh(long x, long y) {
    long x1 = x >> 32;
    long x2 = x & LONG_MASK;
    long y1 = y >> 32;
    long y2 = y & LONG_MASK;
    long z2 = x2 * y2;
    long t = x1 * y2 + (z2 >>> 32);
    long z1 = t & LONG_MASK;
    long z0 = t >> 32;
    z1 += x2 * y1;
    return x1 * y1 + z0 + (z1 >> 32);
  }

  static long unsignedMultiplyHigh(long x, long y) {
    return multiplyHigh(x, y) + ((x >> 63) & y) + ((y >> 63) & x);
  }

  static long floorDiv(long x, int y) {
    long quotient = x / y;
    return (x < 0) != (y < 0) && quotient * y != x ? quotient - 1 : quotient;
  }

  static int floorMod(long x, int y) {
    return (int) (x - floorDiv(x, y) * y);
  }

  static int absExact(int value) {
    if (value == Integer.MIN_VALUE) {
      throw new ArithmeticException("Overflow to represent absolute value of Integer.MIN_VALUE");
    }
    return value < 0 ? -value : value;
  }

  static long absExact(long value) {
    if (value == Long.MIN_VALUE) {
      throw new ArithmeticException("Overflow to represent absolute value of Long.MIN_VALUE");
    }
    return value < 0 ? -value : value;
  }

  static int clamp(long value, int min, int max) {
    if (min > max) {
      throw new IllegalArgumentException(min + " > " + max);
    }
    return (int) Math.min(max, Math.max(value, min));
  }

  static long clamp(long value, long min, long max) {
    if (min > max) {
      throw new IllegalArgumentException(min + " > " + max);
    }
    return Math.min(max, Math.max(value, min));
  }

  static double clamp(double value, double min, double max) {
    if (!(min < max)) {
      if (Double.isNaN(min)) {
        throw new IllegalArgumentException("min is NaN");
      }
      if (Double.isNaN(max)) {
        throw new IllegalArgumentException("max is NaN");
      }
      if (Double.compare(min, max) > 0) {
        throw new IllegalArgumentException(min + " > " + max);
      }
    }
    return Math.min(max, Math.max(value, min));
  }

  static float clamp(float value, float min, float max) {
    if (!(min < max)) {
      if (Float.isNaN(min)) {
        throw new IllegalArgumentException("min is NaN");
      }
      if (Float.isNaN(max)) {
        throw new IllegalArgumentException("max is NaN");
      }
      if (Float.compare(min, max) > 0) {
        throw new IllegalArgumentException(min + " > " + max);
      }
    }
    return Math.min(max, Math.max(value, min));
  }

  static long multiplyExact(long x, int y) { return Math.multiplyExact(x, (long) y); }

  static int unsignedMultiplyExact(int x, int y) {
    long product = (x & LONG_MASK) * (y & LONG_MASK);
    if ((product >>> 32) != 0) throw new ArithmeticException("unsigned integer overflow");
    return (int) product;
  }

  static long unsignedMultiplyExact(long x, int y) { return unsignedMultiplyExact(x, y & LONG_MASK); }

  static long unsignedMultiplyExact(long x, long y) {
    if (unsignedMultiplyHigh(x, y) != 0) throw new ArithmeticException("unsigned long overflow");
    return x * y;
  }

  static int powExact(int base, int exponent) { return power(base, exponent, false); }
  static int unsignedPowExact(int base, int exponent) { return power(base, exponent, true); }
  static long powExact(long base, int exponent) { return power(base, exponent, false); }
  static long unsignedPowExact(long base, int exponent) { return power(base, exponent, true); }

  private static int power(int x, int exponent, boolean unsigned) {
    if (exponent < 0) throw new ArithmeticException("negative exponent");
    int value = 1;
    for (int n = exponent; n > 0; n >>>= 1) {
      if ((n & 1) != 0) value = unsigned ? unsignedMultiplyExact(value, x) : Math.multiplyExact(value, x);
      if (n > 1) x = unsigned ? unsignedMultiplyExact(x, x) : Math.multiplyExact(x, x);
    }
    return value;
  }

  private static long power(long x, int exponent, boolean unsigned) {
    if (exponent < 0) throw new ArithmeticException("negative exponent");
    long value = 1;
    for (int n = exponent; n > 0; n >>>= 1) {
      if ((n & 1) != 0) value = unsigned ? unsignedMultiplyExact(value, x) : Math.multiplyExact(value, x);
      if (n > 1) x = unsigned ? unsignedMultiplyExact(x, x) : Math.multiplyExact(x, x);
    }
    return value;
  }

  // Construct exact decimal values from the binary inputs and round only once.
  private static java.math.BigDecimal sum(double x, double y, double z) {
    return new java.math.BigDecimal(x).multiply(new java.math.BigDecimal(y)).add(new java.math.BigDecimal(z));
  }

  static double fma(double x, double y, double z) {
    if (!Double.isFinite(x) || !Double.isFinite(y) || x == 0 || y == 0) return x * y + z;
    if (!Double.isFinite(z)) return z;
    return sum(x, y, z).doubleValue();
  }

  static float fma(float x, float y, float z) {
    if (!Float.isFinite(x) || !Float.isFinite(y) || x == 0 || y == 0) return x * y + z;
    if (!Float.isFinite(z)) return z;
    return sum(x, y, z).floatValue();
  }
}
