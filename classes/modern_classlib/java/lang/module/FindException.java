package java.lang.module;

public class FindException extends RuntimeException {
  public FindException() {}
  public FindException(String message) { super(message); }
  public FindException(Throwable cause) { super(cause); }
  public FindException(String message, Throwable cause) { super(message, cause); }
}
