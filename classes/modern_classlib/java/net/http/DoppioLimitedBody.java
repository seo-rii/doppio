package java.net.http;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;

/** Account for whole deliveries, without consuming or splitting the buffers. */
final class DoppioLimitedBody<T> implements HttpResponse.BodySubscriber<T> {
  private final HttpResponse.BodySubscriber<T> downstream;
  private final long capacity;
  private long remaining;
  private Flow.Subscription upstream;
  private boolean terminal;

  static void check(long capacity) {
    if (capacity < 0) throw new IllegalArgumentException("capacity must not be negative: " + capacity);
  }

  DoppioLimitedBody(HttpResponse.BodySubscriber<T> downstream, long capacity) {
    this.downstream = Objects.requireNonNull(downstream, "downstreamSubscriber");
    check(capacity);
    this.capacity = remaining = capacity;
  }

  public CompletionStage<T> getBody() { return downstream.getBody(); }

  public void onSubscribe(Flow.Subscription subscription) {
    Objects.requireNonNull(subscription, "subscription");
    if (upstream != null) {
      subscription.cancel();
      return;
    }
    upstream = subscription;
    downstream.onSubscribe(subscription);
  }

  public void onNext(List<ByteBuffer> buffers) {
    Objects.requireNonNull(buffers, "buffers");
    if (terminal || upstream == null) return;
    for (ByteBuffer buffer : buffers) {
      int n = buffer.remaining();
      if (n > remaining) {
        IOException failure = new IOException("body exceeds capacity: " + capacity);
        onError(failure);
        // The VM exchange also owns the public response future. Preserve
        // the body failure when stopping the underlying host transfer.
        if (upstream instanceof DoppioHttpExchange)
          ((DoppioHttpExchange<?>) upstream).rejectBody(failure);
        else upstream.cancel();
        return;
      }
      remaining -= n;
    }
    downstream.onNext(buffers);
  }

  public void onError(Throwable error) {
    Objects.requireNonNull(error, "throwable");
    if (terminal || upstream == null) return;
    terminal = true;
    downstream.onError(error);
  }

  public void onComplete() {
    if (terminal || upstream == null) return;
    terminal = true;
    downstream.onComplete();
  }
}
