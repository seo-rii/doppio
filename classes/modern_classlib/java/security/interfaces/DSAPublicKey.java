package java.security.interfaces;

import java.math.BigInteger;
import java.security.PublicKey;

public interface DSAPublicKey extends DSAKey, PublicKey {
  @Deprecated(since = "19")
  long serialVersionUID = 1234526332779022332L;

  BigInteger getY();
  @Override default DSAParams getParams() { return null; }
}
