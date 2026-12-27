package classes.modern_test;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.*;

public final class HttpExchangeProbe {
  private static void check(boolean b) { if (!b) throw new AssertionError(); }
  public static void main(String[] args) throws Exception {
    URI base = URI.create(args[0]);
    HttpClient client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    HttpRequest get = HttpRequest.newBuilder(base.resolve("/value")).header("X-Example", "request").GET().build();
    HttpResponse<String> response = client.send(get, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    check(response.statusCode() == 200 && response.body().equals("Hi \u2603"));
    check(response.request().equals(get) && response.uri().equals(get.uri()));
    check(response.headers().firstValue("X-Reply").orElseThrow().equals("request"));
    byte[] bytes = {0, -1, 1, 0, -127};
    HttpRequest post = HttpRequest.newBuilder(base.resolve("/echo")).POST(HttpRequest.BodyPublishers.ofByteArray(bytes)).build();
    HttpResponse<byte[]> reply = client.sendAsync(post, HttpResponse.BodyHandlers.ofByteArray()).get();
    check(reply.statusCode() == 201 && Arrays.equals(bytes, reply.body()));
    HttpRequest slow = HttpRequest.newBuilder(base.resolve("/slow")).timeout(Duration.ofMillis(125)).build();
    try {
      client.send(slow, HttpResponse.BodyHandlers.discarding());
      throw new AssertionError("no timeout");
    } catch (HttpTimeoutException expected) {}
    CompletableFuture<?> pending = client.sendAsync(HttpRequest.newBuilder(base.resolve("/slow")).build(),
        HttpResponse.BodyHandlers.ofString());
    check(pending.cancel(true) && pending.isCancelled());
    try { pending.join(); throw new AssertionError("no cancellation"); }
    catch (CancellationException expected) {}
    System.out.println("HTTP|GET=200|header=request|POST=201|binary=5|timeout=true|cancel=true");
  }
}
