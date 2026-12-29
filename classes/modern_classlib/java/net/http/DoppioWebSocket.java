package java.net.http;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;

/** One serialized listener loop per connection. Host sockets expose complete messages. */
final class DoppioWebSocket implements WebSocket {
  private static final int TEXT = 1, BINARY = 2, CLOSE = 3;
  private static final int LIMIT = 4 * 1024 * 1024;
  private final Listener listener;
  private final String endpoint;
  private final String protocols;
  private final int timeout;
  private final CompletableFuture<WebSocket> opening = new CompletableFuture<WebSocket>() {
    @Override public boolean cancel(boolean interrupt) {
      if (!super.cancel(interrupt)) return false;
      DoppioWebSocket.this.abort();
      return true;
    }
  };
  private volatile boolean inputClosed, outputClosed, aborted;
  private volatile long demand;
  private String protocol = "";

  // Written by the host before receive0 resumes the Java worker.
  private String receivedText;
  private byte[] receivedBinary;
  private int receivedCode;
  private StringBuilder text;
  private ByteArrayOutputStream binary;

  private native String open0(String uri, String protocols, int timeout) throws IOException;
  private native int receive0() throws IOException;
  private native void demand0();
  private native void text0(String message) throws IOException;
  private native void binary0(byte[] message) throws IOException;
  private native void close0(int code, String reason) throws IOException;
  private native void release0();

  private DoppioWebSocket(String endpoint, Listener listener, String protocols, int timeout) {
    this.endpoint = endpoint;
    this.listener = listener;
    this.protocols = protocols;
    this.timeout = timeout;
  }

  static CompletableFuture<WebSocket> start(String endpoint, Listener listener, String protocols, int timeout) {
    DoppioWebSocket socket = new DoppioWebSocket(endpoint, listener, protocols, timeout);
    Thread worker = new Thread(socket::listen, "Doppio WebSocket listener");
    worker.setDaemon(true);
    worker.start();
    return socket.opening;
  }

  private void listen() {
    boolean connected = false;
    try {
      if (aborted) return;
      protocol = open0(endpoint, protocols, timeout);
      if (aborted) return;
      connected = true;
      if (!opening.complete(this) || aborted) return;
      listener.onOpen(this);
      while (!aborted) {
        int kind = receive0();
        synchronized (this) {
          if (aborted || kind < 0) break;
          if (demand != Long.MAX_VALUE) demand--;
          if (kind == CLOSE) inputClosed = outputClosed = true;
        }
        if (kind == CLOSE) {
          // The provider has already answered the peer's close frame.
          try { listener.onClose(this, receivedCode, receivedText); }
          catch (Throwable ignored) { /* terminal notification */ }
          return;
        }
        // Each callback owns a distinct immutable payload. There is no
        // recyclable buffer to wait for. Only request() controls delivery.
        if (kind == TEXT) {
          listener.onText(this, receivedText, true);
          receivedText = null;
        } else if (kind == BINARY) {
          listener.onBinary(this, ByteBuffer.wrap(receivedBinary).asReadOnlyBuffer(), true);
          receivedBinary = null;
        } else {
          throw new IOException("Unexpected WebSocket event");
        }
      }
    } catch (Throwable error) {
      inputClosed = outputClosed = true;
      if (!connected) opening.completeExceptionally(error);
      else if (!aborted) {
        try { listener.onError(this, error); }
        catch (Throwable ignored) { /* terminal notification */ }
      }
    } finally {
      release0();
    }
  }

  public synchronized void request(long n) {
    if (n <= 0) throw new IllegalArgumentException("Nonpositive WebSocket demand");
    if (inputClosed) return;
    demand = n > Long.MAX_VALUE - demand ? Long.MAX_VALUE : demand + n;
    demand0();
  }

  public String getSubprotocol() { return protocol; }
  public boolean isInputClosed() { return inputClosed; }
  public boolean isOutputClosed() { return outputClosed; }

  public synchronized void abort() {
    if (aborted) return;
    aborted = inputClosed = outputClosed = true;
    text = null;
    binary = null;
    release0();
  }

  private static CompletableFuture<WebSocket> failed(Throwable error) {
    CompletableFuture<WebSocket> result = new CompletableFuture<>();
    result.completeExceptionally(error);
    return result;
  }

  private static CompletableFuture<WebSocket> closed() {
    return failed(new IOException("WebSocket output closed"));
  }

  public synchronized CompletableFuture<WebSocket> sendText(CharSequence data, boolean last) {
    Objects.requireNonNull(data);
    if (outputClosed) return closed();
    if (binary != null) return failed(new IllegalStateException("Binary message in progress"));
    String fragment = data.toString();
    if (fragment.length() > LIMIT / 2 - (text == null ? 0 : text.length())) {
      return failed(new IOException("WebSocket message too large"));
    }
    if (text == null) text = new StringBuilder();
    text.append(fragment);
    if (last) {
      String message = text.toString();
      text = null;
      if (!StandardCharsets.UTF_8.newEncoder().canEncode(message)) return failed(new IOException("Invalid UTF-16"));
      try { text0(message); }
      catch (IOException error) { return failed(error); }
    }
    return CompletableFuture.completedFuture(this);
  }

  public synchronized CompletableFuture<WebSocket> sendBinary(ByteBuffer data, boolean last) {
    Objects.requireNonNull(data);
    if (outputClosed) return closed();
    if (text != null) return failed(new IllegalStateException("Text message in progress"));
    if (data.remaining() > LIMIT - (binary == null ? 0 : binary.size())) {
      return failed(new IOException("WebSocket message too large"));
    }
    byte[] bytes = new byte[data.remaining()];
    data.get(bytes);
    if (!last || binary != null) {
      if (binary == null) binary = new ByteArrayOutputStream();
      binary.write(bytes,0,bytes.length);
      if (last) {
        bytes = binary.toByteArray();
        binary = null;
      }
    }
    if (last) {
      try { binary0(bytes); }
      catch (IOException error) { return failed(error); }
    }
    return CompletableFuture.completedFuture(this);
  }

  private CompletableFuture<WebSocket> control(ByteBuffer data) {
    Objects.requireNonNull(data);
    if (data.remaining() > 125) return failed(new IllegalArgumentException("Control message too large"));
    if (outputClosed) return closed();
    return failed(new UnsupportedOperationException("The host does not expose WebSocket control frames"));
  }

  public CompletableFuture<WebSocket> sendPing(ByteBuffer data) { return control(data); }
  public CompletableFuture<WebSocket> sendPong(ByteBuffer data) { return control(data); }

  public synchronized CompletableFuture<WebSocket> sendClose(int code, String reason) {
    Objects.requireNonNull(reason);
    boolean providerCode = code == 1001 || code == 1008 || code == 1011;
    if ((!providerCode && code != 1000 && (code < 3000 || code > 4999)) || reason.length() > 123 ||
        !StandardCharsets.UTF_8.newEncoder().canEncode(reason) || reason.getBytes(StandardCharsets.UTF_8).length > 123) {
      return failed(new IllegalArgumentException("Invalid WebSocket close frame"));
    }
    if (outputClosed) return closed();
    if (providerCode) return failed(new UnsupportedOperationException("Close status unavailable on this host"));
    try { close0(code,reason); }
    catch (IOException error) { return failed(error); }
    outputClosed = true;
    text = null;
    binary = null;
    return CompletableFuture.completedFuture(this);
  }
}
