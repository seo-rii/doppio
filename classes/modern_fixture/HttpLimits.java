package classes.modern_test;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.net.http.HttpResponse.*;
import java.nio.ByteBuffer;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.SSLSession;

public final class HttpLimits implements HttpResponse<Void> {
  public int statusCode() { return 200; }
  public HttpRequest request() { return HttpRequest.newBuilder(uri()).build(); }
  public Optional<HttpResponse<Void>> previousResponse() { return Optional.empty(); }
  public HttpHeaders headers() { return HttpHeaders.of(Map.of(), (k,v) -> true); }
  public Void body() { return null; }
  public Optional<SSLSession> sslSession() { return Optional.empty(); }
  public URI uri() { return URI.create("http://127.0.0.1/"); }
  public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }

  static void check(boolean value) { if (!value) throw new AssertionError(); }
  static final class Upstream implements Flow.Subscription {
    int cancelled;
    long demand;
    public void request(long n) { demand = n; }
    public void cancel() { cancelled++; }
  }

  public static void main(String... args) throws Exception {
    check(new HttpLimits().connectionLabel().isEmpty());
    try { BodyHandlers.limiting(null, 0); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { BodySubscribers.limiting(null, 0); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { BodyHandlers.limiting(BodyHandlers.ofByteArray(), -1); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    try { BodySubscribers.limiting(BodySubscribers.ofByteArray(), -1); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    System.out.println("label|empty|null|negative");

    BodyHandler<byte[]> handler = BodyHandlers.limiting(info -> BodySubscribers.ofByteArray(), 3);
    for (int i=0; i<2; i++) {
      BodySubscriber<byte[]> subscriber = handler.apply(null);
      Upstream up = new Upstream(), duplicate = new Upstream();
      subscriber.onSubscribe(up);
      subscriber.onSubscribe(duplicate);
      check(duplicate.cancelled == 1 && up.demand > 0);
      subscriber.onNext(List.of(ByteBuffer.wrap(new byte[]{9,1,2}, 1, 2)));
      subscriber.onNext(List.of(ByteBuffer.wrap(new byte[]{3})));
      subscriber.onComplete();
      check(Arrays.equals(subscriber.getBody().toCompletableFuture().get(), new byte[]{1,2,3}));
      check(up.cancelled == 0);
    }
    System.out.println("limit|per-response|remaining|exact|duplicate");

    Upstream up = new Upstream();
    BodySubscriber<byte[]> subscriber = handler.apply(null);
    subscriber.onSubscribe(up);
    subscriber.onNext(List.of(ByteBuffer.wrap(new byte[]{1})));
    ByteBuffer a = ByteBuffer.wrap(new byte[2]), b = ByteBuffer.wrap(new byte[1]);
    subscriber.onNext(List.of(a,b));
    subscriber.onNext(List.of(a));
    subscriber.onComplete();
    check(up.cancelled == 1 && a.position() == 0 && b.position() == 0);
    try { subscriber.getBody().toCompletableFuture().get(); throw new AssertionError(); }
    catch (ExecutionException expected) {
      check(expected.getCause() instanceof IOException);
      System.out.println("limit|cancel|" + expected.getCause().getMessage());
    }
    BodySubscriber<byte[]> none = BodySubscribers.limiting(BodySubscribers.ofByteArray(), 0);
    none.onSubscribe(new Upstream());
    none.onComplete();
    check(none.getBody().toCompletableFuture().get().length == 0);
    System.out.println("zero|empty");
  }
}
