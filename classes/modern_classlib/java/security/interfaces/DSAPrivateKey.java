package java.security.interfaces;

import java.math.BigInteger;
import java.security.PrivateKey;

public interface DSAPrivateKey extends DSAKey, PrivateKey {
  @Deprecated(since = "19")
  long serialVersionUID = 7776497482533790279L;

  BigInteger getX();
  @Override default DSAParams getParams() { return null; }
}
