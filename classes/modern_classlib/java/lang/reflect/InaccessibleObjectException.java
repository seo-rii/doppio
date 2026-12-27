package java.lang.reflect;

public class InaccessibleObjectException extends RuntimeException {
  private static final long serialVersionUID = 2766541328949570116L;
  public InaccessibleObjectException() {}
  public InaccessibleObjectException(String message) { super(message); }
}
