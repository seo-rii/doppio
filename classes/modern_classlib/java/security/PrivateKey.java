package java.security;

import javax.security.auth.Destroyable;

public interface PrivateKey extends AsymmetricKey, Destroyable {
  @Deprecated(since = "19")
  long serialVersionUID = 6034044314589513430L;
}
