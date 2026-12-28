package java.math;

import java.util.Arrays;

/** Integer square roots and correctly rounded decimal square roots without
 * a floating-point approximation. Remainders decide ties exactly. */
final class DoppioRoots {
  private DoppioRoots() {}

  static byte[] magnitude(byte[] bytes, int start, int length) {
    if (start < 0 || length < 0 || start > bytes.length - length) throw new IndexOutOfBoundsException();
    return Arrays.copyOfRange(bytes, start, start + length);
  }

  static byte[] signed(byte[] bytes, int start, int length) {
    if (bytes.length == 0) throw new NumberFormatException("Zero length BigInteger");
    byte[] slice = magnitude(bytes, start, length);
    return length == 0 ? new byte[]{0} : slice;
  }

  static BigInteger sqrt(BigInteger n) {
    if (n.signum() < 0) throw new ArithmeticException("Negative BigInteger");
    if (n.signum() == 0) return n;
    BigInteger x = BigInteger.ONE.shiftLeft((n.bitLength() + 1) >>> 1);
    for (;;) {
      BigInteger next = x.add(n.divide(x)).shiftRight(1);
      if (next.compareTo(x) >= 0) return x;
      x = next;
    }
  }

  static BigInteger[] sqrtAndRemainder(BigInteger n) {
    BigInteger x = sqrt(n);
    return new BigInteger[]{x,n.subtract(x.multiply(x))};
  }

  static BigDecimal sqrt(BigDecimal n, MathContext context) {
    if (n.signum() < 0) throw new ArithmeticException("Negative BigDecimal");
    int preferred = n.scale() / 2;
    if (n.signum() == 0) return BigDecimal.ZERO.setScale(preferred);
    int precision = context.getPrecision();
    // The radicand is scaled by an even power of ten so that rounding the
    // resulting root to an integer yields precisely the requested digits.
    long exponent = Math.floorDiv((long)n.precision() - n.scale() - 1, 2);
    long scale = precision == 0 ? -(long)Math.floorDiv(-((long)n.scale()), 2) : precision - 1L - exponent;
    long shift = 2 * scale - n.scale();
    BigInteger numerator = n.unscaledValue(), divisor = BigInteger.ONE;
    if (shift < 0) divisor = BigInteger.TEN.pow(Math.toIntExact(-shift));
    else if (shift > 0) numerator = numerator.multiply(BigInteger.TEN.pow(Math.toIntExact(shift)));
    BigInteger x = sqrt(numerator.divide(divisor));
    BigInteger remainder = numerator.subtract(x.multiply(x).multiply(divisor));
    boolean exact = remainder.signum() == 0;
    if (!exact) {
      RoundingMode mode = context.getRoundingMode();
      if (precision == 0 || mode == RoundingMode.UNNECESSARY) throw new ArithmeticException("Rounding necessary");
      int half = remainder.shiftLeft(2).compareTo(x.shiftLeft(2).add(BigInteger.ONE).multiply(divisor));
      if (mode == RoundingMode.UP || mode == RoundingMode.CEILING ||
          (mode == RoundingMode.HALF_UP && half >= 0) ||
          (mode == RoundingMode.HALF_DOWN && half > 0) ||
          (mode == RoundingMode.HALF_EVEN && (half > 0 || half == 0 && x.testBit(0)))) {
        x = x.add(BigInteger.ONE);
      }
    }
    BigDecimal result = new BigDecimal(x, Math.toIntExact(scale)).stripTrailingZeros();
    int available = precision == 0 ? Integer.MAX_VALUE : precision - result.precision();
    long pad = Math.min((long)preferred - result.scale(), available);
    return pad > 0 ? result.setScale(Math.toIntExact(result.scale() + pad)) : result;
  }
}
