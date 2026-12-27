package java.net.http;

import java.io.IOException;

public final class WebSocketHandshakeException extends IOException {
  private static final long serialVersionUID = 1L;
  private final transient HttpResponse<?> response;

  public WebSocketHandshakeException(HttpResponse<?> response) { this.response = response; }

  public HttpResponse<?> getResponse() { return response; }

  public WebSocketHandshakeException initCause(Throwable cause) {
    super.initCause(cause);
    return this;
  }
}
