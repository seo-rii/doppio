package classes.modern_test;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.util.List;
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

  public static void main(String[] args) throws Exception {
    HttpClient client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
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
    check(client.send(get(args[0] + "/continue"), HttpResponse.BodyHandlers.discarding()).statusCode() == 204);
    check(!exchange.isDone());
    probe.subscription.request(1);
    check(exchange.get(30, TimeUnit.SECONDS).body().equals("ab"));
    System.out.println("demand 1+1");
  }
}
