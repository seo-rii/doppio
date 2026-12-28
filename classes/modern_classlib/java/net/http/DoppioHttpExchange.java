package java.net.http;

import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import javax.net.ssl.SSLSession;

/**
 * One bounded, cancellable exchange. Fetch is opt-in at VM creation. The
 * host streams requests in Node and with confirmed browser HTTP/2 or HTTP/3.
 * Browser HTTP/1.x buffers at most 16 MiB and dispatches only on completion.
 * Never replay a failed stream as a second request.
 */
final class DoppioHttpExchange<T> extends CompletableFuture<HttpResponse<T>>
    implements Runnable, HttpResponse.ResponseInfo, Flow.Subscription {
  private final HttpRequest request;
  private final HttpResponse.BodyHandler<T> handler;
  private volatile boolean cancelled;
  private long demand;
  private volatile DoppioHttpUpload upload;
  private boolean invalid;
  private volatile Thread worker;
  private HttpHeaders headers;
  // Initialized by the host before returning the response payload.
  private String responseLines;
  private int status;

  static native boolean enabled();
  native void prepareUpload(boolean buffer);
  native void writeUpload(byte[] data) throws IOException;
  native void finishUpload();
  native void failUpload();
  private native void fetch(String uri, String method, String headers, int timeout) throws IOException;
  private native byte[] readChunk() throws IOException;
  private native void abort();
  private native void release();

  private DoppioHttpExchange(HttpRequest request, HttpResponse.BodyHandler<T> handler) {
    this.request = request;
    this.handler = handler;
  }

  static <T> CompletableFuture<HttpResponse<T>> start(HttpClient client, HttpRequest request,
      HttpResponse.BodyHandler<T> handler) {
    DoppioHttpExchange<T> exchange = new DoppioHttpExchange<>(request, handler);
    if (!enabled() || client.followRedirects() != HttpClient.Redirect.NEVER ||
        client.authenticator().isPresent() || client.cookieHandler().isPresent() || client.proxy().isPresent()) {
      exchange.completeExceptionally(new UnsupportedOperationException("HTTP transport or client configuration unavailable"));
      return exchange;
    }
    Thread task = new Thread(exchange, "Doppio HTTP exchange");
    task.setDaemon(true);
    task.start();
    return exchange;
  }

  static <T> HttpResponse<T> await(CompletableFuture<HttpResponse<T>> result) throws IOException, InterruptedException {
    try {
      return result.get();
    } catch (InterruptedException e) {
      result.cancel(true);
      throw e;
    } catch (ExecutionException e) {
      Throwable cause = e.getCause();
      if (cause instanceof IOException) throw (IOException) cause;
      if (cause instanceof RuntimeException) throw (RuntimeException) cause;
      if (cause instanceof Error) throw (Error) cause;
      throw new IOException(cause);
    }
  }

  public int statusCode() { return status; }
  public HttpHeaders headers() { return headers; }
  public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }

  public synchronized void request(long n) {
    if (n <= 0) invalid = true;
    else demand = n >= Long.MAX_VALUE - demand ? Long.MAX_VALUE : demand + n;
    notifyAll();
  }

  public void cancel() { cancel(true); }
  void rejectBody(IOException reason) {
    if (completeExceptionally(reason)) stop(false);
  }

  public boolean cancel(boolean interrupt) {
    if (!super.cancel(interrupt)) return false;
    stop(interrupt);
    return true;
  }

  private void stop(boolean interrupt) {
    cancelled = true;
    abort();
    Thread running = worker;
    if (interrupt && running != null) running.interrupt();
    synchronized (this) { notifyAll(); }
    DoppioHttpUpload pending = upload;
    if (pending != null) pending.stop();
  }

  public void run() {
    worker = Thread.currentThread();
    try {
      if (cancelled) return;
      StringBuilder lines = new StringBuilder();
      request.headers().map().forEach((name,values) -> {
        for (String value : values) lines.append(name).append(':').append(value).append('\n');
      });
      Optional<HttpRequest.BodyPublisher> publisher = request.bodyPublisher();
      if (cancelled) return;
      int timeout = request.timeout().map(d -> (int)Math.min(Integer.MAX_VALUE, Math.max(1, d.toMillis()))).orElse(0);
      String uri = request.uri().toASCIIString();
      String method = request.method();
      if (publisher.isPresent() && !cancelled) {
        upload = new DoppioHttpUpload(this, publisher.get());
        if (cancelled) return;
        upload.start(method);
      }
      fetch(uri,method,lines.toString(),timeout);
      upload = null;
      if (cancelled) return;
      Map<String,List<String>> received = new LinkedHashMap<>();
      for (String line : responseLines.split("\n")) {
        int separator = line.indexOf(':');
        if (separator > 0) HttpHeaders.add(received,line.substring(0,separator),line.substring(separator+1));
      }
      headers = HttpHeaders.fromBuilderMap(received);
      HttpResponse.BodySubscriber<T> subscriber = handler.apply(this);
      subscriber.onSubscribe(this);
      CompletableFuture<T> body = subscriber.getBody().toCompletableFuture();
      // Keep at most one host chunk ahead so an empty body or EOF does
      // not need a request token. Each onNext consumes one demand unit.
      try {
        while (!cancelled) {
          byte[] chunk = readChunk();
          synchronized (this) {
            while (chunk != null && demand == 0 && !invalid && !cancelled) wait();
            if (cancelled) return;
            if (invalid) throw new IllegalArgumentException("nonpositive demand");
            if (chunk == null) break;
            if (demand != Long.MAX_VALUE) demand--;
          }
          subscriber.onNext(Collections.singletonList(ByteBuffer.wrap(chunk).asReadOnlyBuffer()));
        }
      } catch (IOException | IllegalArgumentException failure) {
        if (!cancelled) subscriber.onError(failure);
        throw failure;
      }
      if (cancelled) return;
      subscriber.onComplete();
      T value = body.get();
      complete(new HttpResponse<T>() {
        public int statusCode() { return status; }
        public HttpRequest request() { return request; }
        public HttpHeaders headers() { return headers; }
        public T body() { return value; }
        public Optional<HttpResponse<T>> previousResponse() { return Optional.empty(); }
        public URI uri() { return request.uri(); }
        public Optional<SSLSession> sslSession() { return Optional.empty(); }
        public HttpClient.Version version() { return DoppioHttpExchange.this.version(); }
      });
    } catch (ExecutionException error) {
      completeExceptionally(error.getCause());
    } catch (Throwable error) {
      Throwable cause = upload == null ? null : upload.failure;
      completeExceptionally(cause == null || error instanceof HttpTimeoutException ? error : cause);
    } finally {
      release();
      if (upload != null) upload.stop();
      upload = null;
      worker = null;
    }
  }
}
