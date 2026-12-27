package java.security.interfaces;

import java.math.BigInteger;
import java.security.PrivateKey;
import java.security.spec.AlgorithmParameterSpec;

public interface RSAPrivateKey extends PrivateKey, RSAKey {
  @Deprecated(since = "19")
  long serialVersionUID = 5187144804936595022L;

  BigInteger getPrivateExponent();
  @Override default AlgorithmParameterSpec getParams() { return null; }
}
