package classes.modern_test;

import java.io.IOException;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.concurrent.ExecutionException;

public final class HttpLifetime {
  static void check(boolean value) { if (!value) throw new AssertionError(); }

  public static void main(String... args) throws Exception {
    HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1/"))
        .POST(HttpRequest.BodyPublishers.ofString("earlier"));
    check(builder.HEAD() == builder);
    HttpRequest request = builder.copy().build();
    check(request.method().equals("HEAD") && request.bodyPublisher().isEmpty());
    System.out.println("HEAD|clears-body|copy");

    HttpClient.Builder clients = HttpClient.newBuilder();
    check(clients.localAddress(InetAddress.getLoopbackAddress()) == clients);
    HttpClient client = clients.localAddress(null).build();
    check(!client.isTerminated());
    check(!client.awaitTermination(Duration.ZERO));
    try { client.awaitTermination(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    client.shutdown();
    check(client.awaitTermination(Duration.ofSeconds(10)));
    check(client.isTerminated());
    client.shutdownNow();
    client.close();
    System.out.println("address|reset|await|shutdown|close");

    try {
      client.sendAsync(request, HttpResponse.BodyHandlers.discarding()).get();
      throw new AssertionError();
    } catch (ExecutionException expected) { check(expected.getCause() instanceof IOException); }
    try { client.send(request, HttpResponse.BodyHandlers.discarding()); throw new AssertionError(); }
    catch (IOException expected) {}
    HttpClient stopped = HttpClient.newHttpClient();
    stopped.shutdownNow();
    stopped.close();
    check(stopped.isTerminated());
    System.out.println("closed|async-io|sync-io|now");
  }
}
