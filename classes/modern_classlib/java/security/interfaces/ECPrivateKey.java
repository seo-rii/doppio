package java.security.interfaces;

import java.math.BigInteger;
import java.security.PrivateKey;
import java.security.spec.ECParameterSpec;

public interface ECPrivateKey extends PrivateKey, ECKey {
  @Deprecated(since = "19")
  long serialVersionUID = -7896394956925609184L;

  BigInteger getS();
  @Override default ECParameterSpec getParams() { return null; }
}
