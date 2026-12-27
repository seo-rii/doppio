package java.security.spec;

import java.math.BigInteger;

public class RSAPrivateKeySpec implements KeySpec {
  private final BigInteger modulus, exponent;
  private final AlgorithmParameterSpec params;

  public RSAPrivateKeySpec(BigInteger modulus, BigInteger exponent) { this(modulus, exponent, null); }

  public RSAPrivateKeySpec(BigInteger modulus, BigInteger exponent, AlgorithmParameterSpec params) {
    this.modulus = modulus;
    this.exponent = exponent;
    this.params = params;
  }

  public BigInteger getModulus() { return modulus; }
  public BigInteger getPrivateExponent() { return exponent; }
  public AlgorithmParameterSpec getParams() { return params; }
}
