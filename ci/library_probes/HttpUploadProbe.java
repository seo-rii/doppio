package classes.modern_test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;

/** The server gates /prefix on receipt of the first POST bytes. */
public final class HttpUploadProbe {
  private final HttpClient client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
  private final String origin;
  private final boolean buffered;
  private final boolean guest;

  HttpUploadProbe(String origin, String host) {
    this.origin = origin;
    buffered = host.equals("chromium");
    guest = !host.equals("native");
  }

  static void check(boolean condition, String message) {
    if (!condition) throw new AssertionError(message);
  }

  private HttpRequest.Builder request(String path) {
    return HttpRequest.newBuilder(URI.create(origin + path)).timeout(Duration.ofSeconds(15));
  }

  private String get(String path) throws Exception {
    return client.send(request(path).build(), HttpResponse.BodyHandlers.ofString()).body();
  }

  private static final class Recording implements Flow.Subscriber<ByteBuffer> {
    Flow.Subscription subscription;
    String seen = "";
    Throwable failure;
    boolean done;
    public void onSubscribe(Flow.Subscription s) { subscription = s; }
    public void onNext(ByteBuffer bytes) { if (bytes.remaining() == 1) seen += (char) bytes.get(); }
    public void onError(Throwable error) { failure = error; }
    public void onComplete() { done = true; }
  }

  private void demand() {
    Recording record = new Recording();
    BodyPublishers.concat(BodyPublishers.ofString("a"), BodyPublishers.ofByteArrays(
      List.of(new byte[]{'b'},new byte[]{'c'}))).subscribe(record);
    check(record.seen.isEmpty() && !record.done, "published before demand");
    record.subscription.request(1);
    check(record.seen.equals("a") && !record.done, "concat first credit");
    record.subscription.request(1);
    check(record.seen.equals("ab") && !record.done, "concat second credit");
    record.subscription.request(1);
    check(record.seen.equals("abc") && record.failure == null && record.done, "concat third credit");

    Recording invalid = new Recording();
    BodyPublishers.ofString("bad").subscribe(invalid);
    invalid.subscription.request(0);
    check(invalid.seen.isEmpty() && invalid.failure instanceof IllegalArgumentException, "zero demand");

    if (!guest) return;
    class Input extends ByteArrayInputStream {
      int closed;
      Input() { super(new byte[50000]); }
      public void close() { closed++; }
    }
    Input input = new Input();
    Recording stream = new Recording();
    BodyPublishers.ofInputStream(() -> input).subscribe(stream);
    check(input.available() == 50000, "eager read");
    stream.subscription.request(1);
    check(input.available() > 0 && input.available() < 50000, "unbounded read");
    stream.subscription.cancel();
    stream.subscription.request(1);
    check(input.closed == 1 && !stream.done, "input cancellation");
  }

  private static final class Gate implements HttpRequest.BodyPublisher, Flow.Subscription {
    final CompletableFuture<Void> waiting = new CompletableFuture<>();
    final CompletableFuture<Void> cancelled = new CompletableFuture<>();
    final boolean first;
    Flow.Subscriber<? super ByteBuffer> subscriber;
    int requests;
    long largest;
    Thread producer;

    Gate(boolean first) { this.first = first; }
    public long contentLength() { return -1; }
    public void subscribe(Flow.Subscriber<? super ByteBuffer> subscriber) {
      this.subscriber = subscriber;
      subscriber.onSubscribe(this);
    }

    public synchronized void request(long n) {
      producer = Thread.currentThread();
      largest = Math.max(n, largest);
      requests++;
      if (requests == 1 && first) subscriber.onNext(ByteBuffer.wrap(new byte[]{'a'}));
      if (!first || requests >= 2 || n > 1) waiting.complete(null);
    }

    public void cancel() { cancelled.complete(null); }

    synchronized void finish() {
      subscriber.onNext(ByteBuffer.wrap(new byte[]{'b'}).asReadOnlyBuffer());
      subscriber.onComplete();
    }
  }

  private void upload() throws Exception {
    Gate gate = new Gate(true);
    HttpRequest.BodyPublisher body = BodyPublishers.concat(gate, BodyPublishers.ofString("c"));
    CompletableFuture<HttpResponse<String>> result = client.sendAsync(
      request("/upload").POST(body).build(), HttpResponse.BodyHandlers.ofString());
    gate.waiting.get(15,TimeUnit.SECONDS);
    check(!result.isDone() && !gate.cancelled.isDone(), "early completion");
    if (guest) check(gate.requests == 2 && gate.largest == 1, "unbounded credit");
    // No final byte can be sent until a separate request confirms that the
    // server already saw 'a' (or that HTTP/1.1 browser buffering is active).
    check(get("/prefix").equals(buffered ? "pending" : "a"), "prefix");
    gate.finish();
    check(result.get(15,TimeUnit.SECONDS).body().equals("abc"), "body");
  }

  private static void reaped(Gate gate) throws Exception {
    gate.cancelled.get(15,TimeUnit.SECONDS);
    gate.producer.join(15000);
    check(!gate.producer.isAlive(), "producer still running");
  }

  private void cancellation() throws Exception {
    for (boolean flag : new boolean[]{false,true}) {
      Gate gate = new Gate(true);
      CompletableFuture<?> result = client.sendAsync(
        request("/cancel-" + flag).POST(gate).build(), HttpResponse.BodyHandlers.discarding());
      gate.waiting.get(15,TimeUnit.SECONDS);
      check(gate.requests == 2 && gate.largest == 1, "publisher demand");
      check(get("/progress-" + flag).equals(buffered ? "pending" : "a"), "cancel prefix");
      check(result.cancel(flag) && result.isCancelled(), "cancel");
      reaped(gate);
      gate.finish(); // Late onNext / onComplete must not restart an upload.
      check(get("/closed-" + flag).equals(buffered ? "pending" : "closed"), "cancelled socket");
    }

    Gate idle = new Gate(false);
    try {
      client.send(request("/idle").timeout(Duration.ofMillis(1500)).POST(idle).build(),
          HttpResponse.BodyHandlers.discarding());
      throw new AssertionError("waiting publisher did not time out");
    } catch (HttpTimeoutException expected) {
      reaped(idle);
    }

    HttpRequest.BodyPublisher invalid = BodyPublishers.fromPublisher(BodyPublishers.ofString("ab"), 1);
    try {
      client.send(request("/invalid").POST(invalid).build(), HttpResponse.BodyHandlers.discarding());
      throw new AssertionError("length mismatch");
    } catch (IOException expected) {
      check(expected.getMessage().contains("content length"), "length mismatch");
    }

    HttpRequest.BodyPublisher large = BodyPublishers.fromPublisher(s -> {
      throw new AssertionError("oversize upload subscribed");
    }, 16777217L);
    try {
      client.send(request("/oversize").POST(large).build(), HttpResponse.BodyHandlers.discarding());
      throw new AssertionError("oversize upload");
    } catch (IOException expected) {
      check(expected.getMessage().contains("16 MiB"), "size limit");
    }
  }

  private void interrupt() throws Exception {
    CompletableFuture<String> outcome = new CompletableFuture<>();
    Thread blocked = Thread.startVirtualThread(() -> {
      try {
        check(Thread.currentThread().isVirtual(), "virtual");
        get("/held");
        outcome.complete("returned");
      } catch (InterruptedException expected) {
        outcome.complete("interrupted");
      } catch (Throwable error) {
        outcome.completeExceptionally(error);
      }
    });
    CompletableFuture<String> progress = new CompletableFuture<>();
    Thread other = Thread.startVirtualThread(() -> {
      try {
        check(Thread.currentThread().isVirtual(), "other virtual");
        progress.complete(get("/tick"));
      } catch (Throwable error) {
        progress.completeExceptionally(error);
      }
    });
    check(progress.get(15,TimeUnit.SECONDS).equals("held"), "concurrent progress");
    other.join(15000);
    check(!other.isAlive() && blocked.isAlive() && !outcome.isDone(), "blocked call");
    blocked.interrupt();
    check(outcome.get(15,TimeUnit.SECONDS).equals("interrupted"), "interrupt");
    blocked.join(15000);
    check(!blocked.isAlive() && get("/released").equals("closed"), "release");
  }

  public static void main(String[] args) throws Exception {
    HttpUploadProbe probe = new HttpUploadProbe(args[0], args[1]);
    if (args[1].equals("chromium-h2")) {
      check(probe.get("/prime").equals("h2"), "prime");
      probe.upload();
      System.out.println("h2 streamed");
      return;
    }
    probe.demand();
    probe.upload();
    probe.interrupt();
    if (probe.guest) probe.cancellation();
    System.out.println("upload " + (probe.buffered ? "buffered" : "streamed") +
      " | demand | virtual interrupt | released" + (probe.guest ? " | cancel | timeout | limit" : ""));
  }
}
