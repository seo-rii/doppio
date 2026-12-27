package java.security.spec;

import java.math.BigInteger;
import java.util.Objects;

public class RSAMultiPrimePrivateCrtKeySpec extends RSAPrivateKeySpec {
  private final BigInteger publicExponent, primeP, primeQ, primeExponentP, primeExponentQ, crtCoefficient;
  private final RSAOtherPrimeInfo[] others;

  public RSAMultiPrimePrivateCrtKeySpec(BigInteger modulus, BigInteger publicExponent,
      BigInteger privateExponent, BigInteger primeP, BigInteger primeQ, BigInteger primeExponentP,
      BigInteger primeExponentQ, BigInteger crtCoefficient, RSAOtherPrimeInfo[] others) {
    this(modulus, publicExponent, privateExponent, primeP, primeQ, primeExponentP,
        primeExponentQ, crtCoefficient, others, null);
  }

  public RSAMultiPrimePrivateCrtKeySpec(BigInteger modulus, BigInteger publicExponent,
      BigInteger privateExponent, BigInteger primeP, BigInteger primeQ, BigInteger primeExponentP,
      BigInteger primeExponentQ, BigInteger crtCoefficient, RSAOtherPrimeInfo[] others,
      AlgorithmParameterSpec params) {
    super(Objects.requireNonNull(modulus, "modulus"), Objects.requireNonNull(privateExponent, "privateExponent"), params);
    this.publicExponent = Objects.requireNonNull(publicExponent, "publicExponent");
    this.primeP = Objects.requireNonNull(primeP, "primeP");
    this.primeQ = Objects.requireNonNull(primeQ, "primeQ");
    this.primeExponentP = Objects.requireNonNull(primeExponentP, "primeExponentP");
    this.primeExponentQ = Objects.requireNonNull(primeExponentQ, "primeExponentQ");
    this.crtCoefficient = Objects.requireNonNull(crtCoefficient, "crtCoefficient");
    if (others != null && others.length == 0) throw new IllegalArgumentException("otherPrimeInfo is empty");
    this.others = others == null ? null : others.clone();
  }

  public BigInteger getPublicExponent() { return publicExponent; }
  public BigInteger getPrimeP() { return primeP; }
  public BigInteger getPrimeQ() { return primeQ; }
  public BigInteger getPrimeExponentP() { return primeExponentP; }
  public BigInteger getPrimeExponentQ() { return primeExponentQ; }
  public BigInteger getCrtCoefficient() { return crtCoefficient; }
  public RSAOtherPrimeInfo[] getOtherPrimeInfo() { return others == null ? null : others.clone(); }
}
