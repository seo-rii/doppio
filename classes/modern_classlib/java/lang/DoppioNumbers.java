package java.lang;

import java.util.Objects;

/** Static delegates for the retained primitive wrappers. */
final class DoppioNumbers {
  private DoppioNumbers() {}

  static int compareUnsigned(byte x, byte y) {
    return Byte.toUnsignedInt(x) - Byte.toUnsignedInt(y);
  }

  static int compareUnsigned(short x, short y) {
    return Short.toUnsignedInt(x) - Short.toUnsignedInt(y);
  }

  // Traverse the selected bits in order, including the sign bit.
  static int compress(int value, int mask) {
    int result = 0, next = 1;
    while (mask != 0) {
      int bit = mask & -mask;
      if ((value & bit) != 0) result |= next;
      next <<= 1;
      mask ^= bit;
    }
    return result;
  }

  static long compress(long value, long mask) {
    long result = 0, next = 1;
    while (mask != 0) {
      long bit = mask & -mask;
      if ((value & bit) != 0) result |= next;
      next <<= 1;
      mask ^= bit;
    }
    return result;
  }

  static int expand(int value, int mask) {
    int result = 0;
    while (mask != 0) {
      int bit = mask & -mask;
      if ((value & 1) != 0) result |= bit;
      value >>>= 1;
      mask ^= bit;
    }
    return result;
  }

  static long expand(long value, long mask) {
    long result = 0;
    while (mask != 0) {
      long bit = mask & -mask;
      if ((value & 1) != 0) result |= bit;
      value >>>= 1;
      mask ^= bit;
    }
    return result;
  }

  private static String digits(CharSequence s, int start, int end) {
    Objects.requireNonNull(s);
    if (start < 0 || end < start || end > s.length()) throw new IndexOutOfBoundsException();
    if (s instanceof String) return ((String)s).substring(start, end);
    return new StringBuilder(end - start).append(s, start, end).toString();
  }

  static int parseInt(CharSequence s, int start, int end, int radix) {
    return Integer.parseInt(digits(s, start, end), radix);
  }

  static int parseUnsignedInt(CharSequence s, int start, int end, int radix) {
    return Integer.parseUnsignedInt(digits(s, start, end), radix);
  }

  static long parseLong(CharSequence s, int start, int end, int radix) {
    return Long.parseLong(digits(s, start, end), radix);
  }

  static long parseUnsignedLong(CharSequence s, int start, int end, int radix) {
    return Long.parseUnsignedLong(digits(s, start, end), radix);
  }

  static float float16ToFloat(short value) {
    int sign = (value & 0x8000) << 16;
    int exponent = (value >>> 10) & 31;
    int mantissa = value & 1023;
    if (exponent == 31) return Float.intBitsToFloat(sign | 0x7f800000 | (mantissa << 13));
    if (exponent == 0) {
      if (mantissa == 0) return Float.intBitsToFloat(sign);
      int shift = Integer.numberOfLeadingZeros(mantissa) - 21;
      mantissa = (mantissa << shift) & 1023;
      exponent = 1 - shift;
    }
    return Float.intBitsToFloat(sign | ((exponent + 112) << 23) | (mantissa << 13));
  }

  static short floatToFloat16(float value) {
    int bits = Float.floatToRawIntBits(value);
    int sign = (bits >>> 16) & 0x8000;
    int exponent = (bits >>> 23) & 255;
    int mantissa = bits & 0x7fffff;
    if (exponent == 255 && mantissa != 0)
      return (short)(sign | 0x7e00 | (mantissa >>> 13));
    if (exponent > 142) return (short)(sign | 0x7c00);
    if (exponent < 102) return (short)sign;
    int shift = 13, result = (exponent - 112) << 10;
    if (exponent <= 112) {
      // The implicit leading one becomes an explicit subnormal bit.
      shift += 113 - exponent;
      mantissa |= 0x800000;
      result = 0;
    }
    result |= mantissa >>> shift;
    int remainder = mantissa & ((1 << shift) - 1);
    int half = 1 << (shift - 1);
    if (remainder > half || (remainder == half && (result & 1) != 0)) result++;
    return (short)(sign | result);
  }
}
