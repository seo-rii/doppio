package java.security.spec;

import java.math.BigInteger;

public class RSAPublicKeySpec implements KeySpec {
  private final BigInteger modulus, exponent;
  private final AlgorithmParameterSpec params;

  public RSAPublicKeySpec(BigInteger modulus, BigInteger exponent) { this(modulus, exponent, null); }

  public RSAPublicKeySpec(BigInteger modulus, BigInteger exponent, AlgorithmParameterSpec params) {
    this.modulus = modulus;
    this.exponent = exponent;
    this.params = params;
  }

  public BigInteger getModulus() { return modulus; }
  public BigInteger getPublicExponent() { return exponent; }
  public AlgorithmParameterSpec getParams() { return params; }
}
