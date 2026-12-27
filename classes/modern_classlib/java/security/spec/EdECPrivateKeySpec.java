package java.security.spec;

import java.util.Objects;

public final class EdECPrivateKeySpec implements KeySpec {
  private final NamedParameterSpec params;
  private final byte[] bytes;

  public EdECPrivateKeySpec(NamedParameterSpec params, byte[] bytes) {
    this.params = Objects.requireNonNull(params);
    this.bytes = Objects.requireNonNull(bytes).clone();
  }

  public NamedParameterSpec getParams() { return params; }
  public byte[] getBytes() { return bytes.clone(); }
}
