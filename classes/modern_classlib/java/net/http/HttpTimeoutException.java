package java.net.http;

public class HttpTimeoutException extends java.io.IOException {
  private static final long serialVersionUID = 981344271622632951L;

  public HttpTimeoutException(String message) { super(message); }
}
