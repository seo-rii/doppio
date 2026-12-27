package java.security.spec;

import java.math.BigInteger;
import java.util.Objects;

public class XECPublicKeySpec implements KeySpec {
  private final AlgorithmParameterSpec params;
  private final BigInteger u;

  public XECPublicKeySpec(AlgorithmParameterSpec params, BigInteger u) {
    this.params = Objects.requireNonNull(params);
    this.u = Objects.requireNonNull(u);
  }

  public AlgorithmParameterSpec getParams() { return params; }
  public BigInteger getU() { return u; }
}
