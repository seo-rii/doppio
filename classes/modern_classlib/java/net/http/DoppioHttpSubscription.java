package java.net.http;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Objects;
import java.util.concurrent.Flow;

/** A serial drain loop for synchronous sources and asynchronous concatenation. */
abstract class DoppioHttpSubscription implements Flow.Subscription {
  private final Flow.Subscriber<? super ByteBuffer> target;
  private long demand;
  private boolean draining;
  boolean stopped;
  boolean done;
  ByteBuffer pending;
  Throwable failure;

  DoppioHttpSubscription(Flow.Subscriber<? super ByteBuffer> target) {
    this.target = Objects.requireNonNull(target);
  }

  final void start() {
    target.onSubscribe(this);
    drain();
  }

  public final void request(long n) {
    synchronized (this) {
      if (stopped) return;
      if (n <= 0) failure = new IllegalArgumentException("nonpositive demand");
      else demand += Math.min(n, Long.MAX_VALUE - demand);
    }
    drain();
  }

  public final void cancel() {
    synchronized (this) {
      if (stopped) return;
      stopped = true;
      pending = null;
    }
    close();
  }

  void close() {}

  // Select work under the monitor, then call guest code outside it. Reentrant
  // requests add credit without recursing into the subscriber.
  abstract Runnable nextTask();

  private Runnable poll() {
    if (stopped) return null;
    if (failure != null) {
      stopped = true;
      pending = null;
      return () -> { close(); target.onError(failure); };
    }
    if (pending != null) {
      ByteBuffer item = pending;
      pending = null;
      if (demand != Long.MAX_VALUE) demand--;
      return () -> target.onNext(item);
    }
    if (done) {
      stopped = true;
      return () -> { close(); target.onComplete(); };
    }
    return demand > 0 ? nextTask() : null;
  }

  final void drain() {
    synchronized (this) {
      if (draining || stopped) return;
      draining = true;
    }
    for (;;) {
      Runnable task;
      synchronized (this) {
        task = poll();
        if (task == null) {
          draining = false;
          return;
        }
      }
      try {
        task.run();
      } catch (Throwable error) {
        synchronized (this) {
          if (!stopped) failure = error;
        }
      }
    }
  }

  abstract static class Source extends DoppioHttpSubscription {
    Source(Flow.Subscriber<? super ByteBuffer> target) { super(target); }

    abstract ByteBuffer read() throws IOException;

    final Runnable nextTask() {
      return () -> {
        try {
          ByteBuffer item = read();
          synchronized (this) {
            if (!stopped) {
              pending = item;
              if (item == null) done = true;
            }
          }
        } catch (IOException error) {
          synchronized (this) { failure = error; }
        }
      };
    }
  }

  static final class Concat extends DoppioHttpSubscription implements Flow.Subscriber<ByteBuffer> {
    private final HttpRequest.BodyPublisher[] publishers;
    private Flow.Subscription upstream;
    private int index;
    private boolean waiting;

    Concat(Flow.Subscriber<? super ByteBuffer> target, HttpRequest.BodyPublisher[] publishers) {
      super(target);
      this.publishers = publishers;
      done = publishers.length == 0;
    }

    Runnable nextTask() {
      if (waiting) return null;
      waiting = true;
      Flow.Subscription current = upstream;
      if (current != null) return () -> current.request(1);
      HttpRequest.BodyPublisher next = publishers[index++];
      return () -> next.subscribe(this);
    }

    public void onSubscribe(Flow.Subscription incoming) {
      Objects.requireNonNull(incoming);
      boolean reject;
      synchronized (this) {
        reject = stopped || upstream != null;
        if (!reject) {
          upstream = incoming;
          waiting = false;
        }
      }
      if (reject) incoming.cancel();
      else drain();
    }

    public void onNext(ByteBuffer item) {
      Objects.requireNonNull(item);
      synchronized (this) {
        if (stopped) return;
        if (!waiting || upstream == null) failure = new IllegalStateException("HTTP body emitted without demand");
        else pending = item;
        waiting = false;
      }
      drain();
    }

    public void onError(Throwable error) {
      Objects.requireNonNull(error);
      synchronized (this) {
        if (stopped) return;
        failure = error;
        upstream = null;
      }
      drain();
    }

    public void onComplete() {
      synchronized (this) {
        if (stopped) return;
        upstream = null;
        waiting = false;
        done = index == publishers.length;
      }
      drain();
    }

    void close() {
      Flow.Subscription current;
      synchronized (this) {
        current = upstream;
        upstream = null;
      }
      if (current != null) current.cancel();
    }
  }
}
