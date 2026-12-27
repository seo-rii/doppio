package java.security.spec;

import java.util.Objects;

public final class EdECPublicKeySpec implements KeySpec {
  private final NamedParameterSpec params;
  private final EdECPoint point;

  public EdECPublicKeySpec(NamedParameterSpec params, EdECPoint point) {
    this.params = Objects.requireNonNull(params);
    this.point = Objects.requireNonNull(point);
  }

  public NamedParameterSpec getParams() { return params; }
  public EdECPoint getPoint() { return point; }
}
