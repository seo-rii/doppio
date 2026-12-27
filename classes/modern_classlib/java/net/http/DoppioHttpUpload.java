package java.net.http;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Objects;
import java.util.concurrent.Flow;

/**
 * A single credit bridges guest Flow to an asynchronous host write. Keep the
 * dispatcher free to time out or abort even when a publisher never responds.
 */
final class DoppioHttpUpload implements Flow.Subscriber<ByteBuffer>, Runnable {
  static final int LIMIT = 16 * 1024 * 1024;
  private final DoppioHttpExchange<?> exchange;
  private final HttpRequest.BodyPublisher body;
  private final long length;
  private final Thread producer;
  private Flow.Subscription subscription;
  private boolean requested;
  private ByteBuffer pending;
  private boolean done;
  private boolean stopped;
  volatile Throwable failure;

  DoppioHttpUpload(DoppioHttpExchange<?> exchange, HttpRequest.BodyPublisher body) throws IOException {
    this.exchange = exchange;
    this.body = body;
    length = body.contentLength();
    if (length > LIMIT) throw new IOException("HTTP request exceeds 16 MiB");
    producer = new Thread(this, "Doppio HTTP upload");
    producer.setDaemon(true);
  }

  void start(String method) {
    exchange.prepareUpload(length == 0 || "GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method));
    producer.start();
  }

  public void onSubscribe(Flow.Subscription incoming) {
    Objects.requireNonNull(incoming);
    synchronized (this) {
      if (subscription == null && !done && !stopped) {
        subscription = incoming;
        notifyAll();
        return;
      }
    }
    incoming.cancel();
  }

  public synchronized void onNext(ByteBuffer buffer) {
    Objects.requireNonNull(buffer);
    if (stopped || done) return;
    if (!requested) {
      onError(new IllegalStateException("HTTP body emitted without demand"));
      return;
    }
    requested = false;
    pending = buffer;
    notifyAll();
  }

  public synchronized void onError(Throwable error) {
    Objects.requireNonNull(error);
    if (stopped || done) return;
    failure = error;
    done = true;
    notifyAll();
    // An asynchronous failure must also unblock any write awaiting a pull.
    exchange.failUpload();
  }

  public synchronized void onComplete() {
    if (stopped || done) return;
    done = true;
    notifyAll();
  }

  void stop() {
    Flow.Subscription upstream;
    synchronized (this) {
      if (stopped) return;
      stopped = true;
      pending = null;
      upstream = done ? null : subscription;
      subscription = null;
      notifyAll();
    }
    if (Thread.currentThread() != producer) producer.interrupt();
    if (upstream != null) upstream.cancel();
  }

  public void run() {
    try {
      synchronized (this) {
        if (stopped) return;
      }
      body.subscribe(this);
      int total = 0;
      for (;;) {
        Flow.Subscription ask = null;
        ByteBuffer part;
        synchronized (this) {
          while (!stopped && !done && pending == null && (subscription == null || requested)) wait();
          if (stopped) return;
          if (failure != null) throw failure;
          part = pending;
          pending = null;
          if (part == null) {
            if (done) break;
            requested = true;
            ask = subscription;
          }
        }
        // No external calls under the monitor. Synchronous publishers can
        // both emit and complete before request returns.
        if (ask != null) {
          ask.request(1);
          continue;
        }
        if (part.remaining() > LIMIT - total) throw new IOException("HTTP request exceeds 16 MiB");
        total += part.remaining();
        if (length >= 0 && total > length) throw new IOException("Invalid HTTP content length");
        while (part.hasRemaining()) {
          byte[] bytes = new byte[Math.min(part.remaining(), 16384)];
          part.get(bytes);
          exchange.writeUpload(bytes);
        }
      }
      if (length >= 0 && total != length) throw new IOException("Invalid HTTP content length");
      exchange.finishUpload();
    } catch (Throwable error) {
      synchronized (this) {
        if (stopped) return;
        failure = error;
      }
      exchange.failUpload();
    } finally {
      stop();
    }
  }
}
