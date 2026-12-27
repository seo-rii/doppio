package java.security.spec;

import java.util.Objects;

public class XECPrivateKeySpec implements KeySpec {
  private final AlgorithmParameterSpec params;
  private final byte[] scalar;

  public XECPrivateKeySpec(AlgorithmParameterSpec params, byte[] scalar) {
    this.params = Objects.requireNonNull(params);
    this.scalar = Objects.requireNonNull(scalar).clone();
  }

  public AlgorithmParameterSpec getParams() { return params; }
  public byte[] getScalar() { return scalar.clone(); }
}
