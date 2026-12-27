package java.security;

public class InvalidParameterException extends IllegalArgumentException {
  private static final long serialVersionUID = -857968536935667808L;

  public InvalidParameterException() {}
  public InvalidParameterException(String message) { super(message); }
  public InvalidParameterException(String message, Throwable cause) { super(message, cause); }
  public InvalidParameterException(Throwable cause) { super(cause); }
}
