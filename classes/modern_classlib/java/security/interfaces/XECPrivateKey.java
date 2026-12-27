package java.security.interfaces;

import java.security.PrivateKey;
import java.security.spec.AlgorithmParameterSpec;
import java.util.Optional;

public interface XECPrivateKey extends XECKey, PrivateKey {
  Optional<byte[]> getScalar();
  @Override default AlgorithmParameterSpec getParams() { return null; }
}
