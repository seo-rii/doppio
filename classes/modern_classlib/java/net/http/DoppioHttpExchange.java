package java.net.http;

import java.io.ByteArrayOutputStream;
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

/** One bounded, cancellable exchange. Fetch is opt-in at VM creation. */
final class DoppioHttpExchange<T> extends CompletableFuture<HttpResponse<T>>
    implements Runnable, HttpResponse.ResponseInfo, Flow.Subscription {
  private final HttpRequest request;
  private final HttpResponse.BodyHandler<T> handler;
  private volatile boolean cancelled;
  private long demand;
  private volatile CompletableFuture<byte[]> publishing;
  private boolean invalid;
  private volatile Flow.Subscription publisher;
  private volatile Thread worker;
  private HttpHeaders headers;
  // Initialized by the host before returning the response payload.
  private String responseLines;
  private int status;

  static native boolean enabled();
  private native void fetch(String uri, String method, String headers, byte[] body, int timeout) throws IOException;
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
  public boolean cancel(boolean interrupt) {
    if (!super.cancel(interrupt)) return false;
    cancelled = true;
    abort();
    Thread running = worker;
    if (interrupt && running != null) running.interrupt();
    synchronized (this) { notifyAll(); }
    Flow.Subscription pending = publisher;
    if (pending != null) pending.cancel();
    CompletableFuture<byte[]> waiting = publishing;
    if (waiting != null) waiting.cancel(false);
    return true;
  }

  private byte[] payload() throws Exception {
    if (!request.bodyPublisher().isPresent()) return null;
    HttpRequest.BodyPublisher body = request.bodyPublisher().get();
    CompletableFuture<byte[]> result = new CompletableFuture<>();
    publishing = result;
    if (cancelled) return null;
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    body.subscribe(new Flow.Subscriber<ByteBuffer>() {
      public void onSubscribe(Flow.Subscription s) {
        publisher = s;
        if (cancelled) s.cancel();
        else s.request(Long.MAX_VALUE);
      }
      public void onNext(ByteBuffer buffer) {
        if (cancelled || result.isDone()) return;
        if (buffer.remaining() > 16777216 - bytes.size()) {
          result.completeExceptionally(new IOException("HTTP request exceeds 16 MiB"));
          publisher.cancel();
          return;
        }
        byte[] chunk = new byte[buffer.remaining()];
        buffer.get(chunk);
        bytes.write(chunk,0,chunk.length);
      }
      public void onError(Throwable error) { result.completeExceptionally(error); }
      public void onComplete() { result.complete(bytes.toByteArray()); }
    });
    byte[] data = result.get();
    publishing = null;
    publisher = null;
    if (body.contentLength() >= 0 && data.length != body.contentLength()) throw new IOException("Invalid HTTP content length");
    return data;
  }

  public void run() {
    worker = Thread.currentThread();
    try {
      if (cancelled) return;
      StringBuilder lines = new StringBuilder();
      request.headers().map().forEach((name,values) -> {
        for (String value : values) lines.append(name).append(':').append(value).append('\n');
      });
      byte[] bytes = payload();
      if (cancelled) return;
      int timeout = request.timeout().map(d -> (int)Math.min(Integer.MAX_VALUE, Math.max(1, d.toMillis()))).orElse(0);
      fetch(request.uri().toASCIIString(),request.method(),lines.toString(),bytes,timeout);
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
      completeExceptionally(error);
    } finally {
      release();
      publishing = null;
      worker = null;
      publisher = null;
    }
  }
}
