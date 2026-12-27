package javax.xml.crypto.dsig.spec;

import java.security.spec.PSSParameterSpec;
import java.util.Objects;

public final class RSAPSSParameterSpec implements SignatureMethodParameterSpec {
  private final PSSParameterSpec params;

  public RSAPSSParameterSpec(PSSParameterSpec params) { this.params = Objects.requireNonNull(params); }
  public PSSParameterSpec getPSSParameterSpec() { return params; }
}
