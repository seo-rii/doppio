package classes.modern_test;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.*;

public final class HttpDemandProbe implements HttpResponse.BodySubscriber<String> {
  private final CompletableFuture<String> result = new CompletableFuture<>();
  private final CompletableFuture<Boolean> first = new CompletableFuture<>();
  private final StringBuilder bytes = new StringBuilder();
  private volatile Flow.Subscription subscription;

  public CompletionStage<String> getBody() { return result; }
  public void onSubscribe(Flow.Subscription s) {
    subscription = s;
    s.request(1);
  }
  public void onNext(List<ByteBuffer> buffers) {
    for (ByteBuffer b : buffers) while (b.hasRemaining()) bytes.append((char)b.get());
    first.complete(bytes.toString().equals("a"));
  }
  public void onError(Throwable t) { result.completeExceptionally(t); }
  public void onComplete() { result.complete(bytes.toString()); }

  static HttpRequest get(String url) { return HttpRequest.newBuilder(URI.create(url)).build(); }
  static void check(boolean b) { if (!b) throw new AssertionError(); }

  // Pause the guest worker after its payload check, before native dispatch.
  // The loopback server records any request that escapes cancellation.
  private static final class DeferredRequest extends HttpRequest {
    final CompletableFuture<Thread> entered = new CompletableFuture<>();
    final CompletableFuture<Void> proceed = new CompletableFuture<>();
    final HttpRequest request;
    DeferredRequest(String url) { request = get(url); }
    public Optional<BodyPublisher> bodyPublisher() { return request.bodyPublisher(); }
    public String method() { return request.method(); }
    public Optional<Duration> timeout() {
      entered.complete(Thread.currentThread());
      proceed.join();
      return Optional.empty();
    }
    public boolean expectContinue() { return false; }
    public URI uri() { return request.uri(); }
    public Optional<HttpClient.Version> version() { return request.version(); }
    public HttpHeaders headers() { return request.headers(); }
  }

  private static void cancelBeforeFetch(HttpClient client, String origin, boolean interrupt) throws Exception {
    DeferredRequest request = new DeferredRequest(origin + "/cancel-before-fetch");
    CompletableFuture<?> future = client.sendAsync(request, HttpResponse.BodyHandlers.discarding());
    Thread worker = request.entered.get(15, TimeUnit.SECONDS);
    try {
      check(future.cancel(interrupt) && future.isCancelled());
    } finally {
      request.proceed.complete(null);
    }
    worker.join(15000);
    check(!worker.isAlive());
  }

  public static void main(String[] args) throws Exception {
    HttpClient client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    if (args.length == 2 && args[0].equals("cancel")) {
      cancelBeforeFetch(client, args[1], false);
      cancelBeforeFetch(client, args[1], true);
      System.out.println("cancel before fetch");
      return;
    }
    if (args.length == 2) {
      // A guest property change must never expand a startup grant.
      System.setProperty("doppio.http.origin", args[1]);
      try {
        client.send(get(args[1] + "/denied"), HttpResponse.BodyHandlers.discarding());
        throw new AssertionError("Origin grant changed");
      } catch (IOException expected) {
        check(!args[0].equals("disabled"));
      } catch (UnsupportedOperationException expected) {
        check(args[0].equals("disabled"));
      }
      System.out.println("grant denied");
      return;
    }
    HttpDemandProbe probe = new HttpDemandProbe();
    CompletableFuture<HttpResponse<String>> exchange = client.sendAsync(get(args[0] + "/stream"), info -> probe);
    // The server withholds its last byte until the first onNext. A client
    // that reads the entire response before delivering bytes will time out.
    check(probe.first.get(30, TimeUnit.SECONDS));
    check(client.send(get(args[0] + "/continue"), HttpResponse.BodyHandlers.ofString()).body().equals("ack"));
    check(!exchange.isDone());
    probe.subscription.request(1);
    check(exchange.get(30, TimeUnit.SECONDS).body().equals("ab"));
    System.out.println("demand 1+1");
  }
}
