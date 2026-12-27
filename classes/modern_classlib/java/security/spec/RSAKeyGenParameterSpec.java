package java.security.spec;

import java.math.BigInteger;

public class RSAKeyGenParameterSpec implements AlgorithmParameterSpec {
  public static final BigInteger F0 = BigInteger.valueOf(3);
  public static final BigInteger F4 = BigInteger.valueOf(65537);

  private final int size;
  private final BigInteger exponent;
  private final AlgorithmParameterSpec params;

  public RSAKeyGenParameterSpec(int size, BigInteger exponent) { this(size, exponent, null); }

  public RSAKeyGenParameterSpec(int size, BigInteger exponent, AlgorithmParameterSpec params) {
    this.size = size;
    this.exponent = exponent;
    this.params = params;
  }

  public int getKeysize() { return size; }
  public BigInteger getPublicExponent() { return exponent; }
  public AlgorithmParameterSpec getKeyParams() { return params; }
}
