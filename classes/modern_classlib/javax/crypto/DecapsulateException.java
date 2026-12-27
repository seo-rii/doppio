package javax.crypto;

import java.security.GeneralSecurityException;

public class DecapsulateException extends GeneralSecurityException {
  private static final long serialVersionUID = 21L;

  public DecapsulateException(String message) { super(message); }
  public DecapsulateException(String message, Throwable cause) { super(message, cause); }
}
