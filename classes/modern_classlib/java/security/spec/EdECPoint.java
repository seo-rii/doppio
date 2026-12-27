package java.security.spec;

import java.math.BigInteger;
import java.util.Objects;

public final class EdECPoint {
  private final boolean odd;
  private final BigInteger y;

  public EdECPoint(boolean xOdd, BigInteger y) {
    this.odd = xOdd;
    this.y = Objects.requireNonNull(y);
  }

  public boolean isXOdd() { return odd; }
  public BigInteger getY() { return y; }
}
