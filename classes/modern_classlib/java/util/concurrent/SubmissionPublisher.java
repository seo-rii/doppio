package java.util.concurrent;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.function.BiConsumer;
import java.util.function.BiPredicate;
import java.util.function.Consumer;

public class SubmissionPublisher<T> implements Flow.Publisher<T>, AutoCloseable {
  private final Executor executor;
  private final int maxBufferCapacity;
  private final BiConsumer<? super Flow.Subscriber<? super T>, ? super Throwable> exceptionHandler;
  private final ArrayList<BufferedSubscription> subscriptions = new ArrayList<BufferedSubscription>();
  private volatile boolean closed;
  private volatile Throwable closedException;

  public SubmissionPublisher() {
    this(ForkJoinPool.commonPool(), Flow.defaultBufferSize(), null);
  }

  public SubmissionPublisher(Executor executor, int maxBufferCapacity) {
    this(executor, maxBufferCapacity, null);
  }

  public SubmissionPublisher(
      Executor executor,
      int maxBufferCapacity,
      BiConsumer<? super Flow.Subscriber<? super T>, ? super Throwable> handler) {
    this.executor = Objects.requireNonNull(executor);
    if (maxBufferCapacity <= 0) {
      throw new IllegalArgumentException("maxBufferCapacity must be positive");
    }
    int roundedCapacity = 1;
    while (roundedCapacity < maxBufferCapacity && roundedCapacity < (1 << 30)) {
      roundedCapacity <<= 1;
    }
    this.maxBufferCapacity = roundedCapacity;
    this.exceptionHandler = handler;
  }

  public void subscribe(Flow.Subscriber<? super T> subscriber) {
    Objects.requireNonNull(subscriber);
    BufferedSubscription subscription = new BufferedSubscription(subscriber);
    BufferedSubscription duplicate = null;
    synchronized (this) {
      if (closed) {
        subscription.finishing = true;
        subscription.failure = closedException;
      } else {
        for (BufferedSubscription current : subscriptions) {
          if (subscriber.equals(current.subscriber) && !current.canceled) {
            duplicate = current;
            break;
          }
        }
        if (duplicate == null) subscriptions.add(subscription);
      }
    }
    if (duplicate != null) duplicate.finish(new IllegalStateException("Duplicate subscription"));
    else subscription.schedule();
  }

  public int submit(T item) {
    return publish(item, -1L, null);
  }

  public int offer(T item, BiPredicate<Flow.Subscriber<? super T>, ? super T> onDrop) {
    return publish(item, 0L, onDrop);
  }

  public int offer(
      T item,
      long timeout,
      TimeUnit unit,
      BiPredicate<Flow.Subscriber<? super T>, ? super T> onDrop) {
    return publish(item, Math.max(0L, unit.toNanos(timeout)), onDrop);
  }

  private int publish(T item, long timeoutNanos,
      BiPredicate<Flow.Subscriber<? super T>, ? super T> onDrop) {
    Objects.requireNonNull(item);
    ArrayList<BufferedSubscription> targets;
    synchronized (this) {
      if (closed) throw new IllegalStateException("closed");
      targets = new ArrayList<BufferedSubscription>(subscriptions);
    }
    int maxLag = 0;
    int drops = 0;
    for (BufferedSubscription subscription : targets) {
      int lag = subscription.enqueue(item, timeoutNanos);
      if (lag < 0 && onDrop != null && onDrop.test(subscription.subscriber, item)) {
        lag = subscription.enqueue(item, 0L);
      }
      if (lag < 0) drops++;
      else maxLag = Math.max(maxLag, lag);
    }
    return drops == 0 ? maxLag : -drops;
  }

  public void close() {
    finish(null);
  }

  public void closeExceptionally(Throwable error) {
    finish(Objects.requireNonNull(error));
  }

  private void finish(Throwable error) {
    ArrayList<BufferedSubscription> targets;
    synchronized (this) {
      if (closed) return;
      closedException = error;
      closed = true;
      targets = new ArrayList<BufferedSubscription>(subscriptions);
      subscriptions.clear();
    }
    for (BufferedSubscription subscription : targets) subscription.finish(error);
  }

  public boolean isClosed() {
    return closed;
  }

  public Throwable getClosedException() {
    return closedException;
  }

  public boolean hasSubscribers() {
    return getNumberOfSubscribers() > 0;
  }

  public synchronized int getNumberOfSubscribers() {
    int count = 0;
    for (BufferedSubscription subscription : subscriptions) {
      if (!subscription.canceled) {
        count++;
      }
    }
    return count;
  }

  public synchronized List<Flow.Subscriber<? super T>> getSubscribers() {
    ArrayList<Flow.Subscriber<? super T>> subscribers = new ArrayList<Flow.Subscriber<? super T>>();
    for (BufferedSubscription subscription : subscriptions) {
      if (!subscription.canceled) {
        subscribers.add(subscription.subscriber);
      }
    }
    return Collections.unmodifiableList(subscribers);
  }

  public synchronized boolean isSubscribed(Flow.Subscriber<? super T> subscriber) {
    Objects.requireNonNull(subscriber);
    for (BufferedSubscription subscription : subscriptions) {
      if (!subscription.canceled && subscriber.equals(subscription.subscriber)) {
        return true;
      }
    }
    return false;
  }

  public Executor getExecutor() {
    return executor;
  }

  public int getMaxBufferCapacity() {
    return maxBufferCapacity;
  }

  public synchronized int estimateMaximumLag() {
    int maxLag = 0;
    for (BufferedSubscription subscription : subscriptions) {
      if (!subscription.canceled) maxLag = Math.max(maxLag, subscription.lag());
    }
    return maxLag;
  }

  public synchronized long estimateMinimumDemand() {
    long minDemand = Long.MAX_VALUE;
    boolean found = false;
    for (BufferedSubscription subscription : subscriptions) {
      if (!subscription.canceled) {
        found = true;
        minDemand = Math.min(minDemand, subscription.available());
      }
    }
    return found ? minDemand : 0L;
  }

  public CompletableFuture<Void> consume(final Consumer<? super T> consumer) {
    Objects.requireNonNull(consumer);
    final CompletableFuture<Void> future = new CompletableFuture<Void>();
    subscribe(new Flow.Subscriber<T>() {
      public void onSubscribe(Flow.Subscription subscription) {
        future.whenComplete((value, failure) -> subscription.cancel());
        subscription.request(Long.MAX_VALUE);
      }

      public void onNext(T item) {
        try {
          if (!future.isDone()) consumer.accept(item);
        } catch (RuntimeException exception) {
          future.completeExceptionally(exception);
        } catch (Error error) {
          future.completeExceptionally(error);
        }
      }

      public void onError(Throwable throwable) {
        future.completeExceptionally(throwable);
      }

      public void onComplete() {
        future.complete(null);
      }
    });
    return future;
  }

  private synchronized void removeSubscription(BufferedSubscription subscription) {
    subscriptions.remove(subscription);
  }

  // Exactly one executor task owns a subscriber's callbacks, even when its
  // Executor runs commands inline and the subscriber requests more in onNext.
  private final class BufferedSubscription implements Flow.Subscription, Runnable {
    private final Flow.Subscriber<? super T> subscriber;
    private final ArrayDeque<T> queue = new ArrayDeque<T>();
    private long demand;
    private volatile boolean canceled;
    private boolean started, draining, finishing;
    private Throwable failure;

    BufferedSubscription(Flow.Subscriber<? super T> subscriber) {
      this.subscriber = subscriber;
    }

    synchronized int lag() { return queue.size(); }
    synchronized long available() { return demand - queue.size(); }

    public void request(long n) {
      if (n <= 0L) {
        finish(new IllegalArgumentException("non-positive subscription request"));
        return;
      }
      synchronized (this) {
        if (canceled) return;
        long newDemand = demand + n;
        demand = newDemand < 0L ? Long.MAX_VALUE : newDemand;
      }
      schedule();
    }

    public void cancel() {
      synchronized (this) {
        if (canceled) return;
        canceled = true;
        queue.clear();
        notifyAll();
      }
      removeSubscription(this);
    }

    // A negative timeout denotes uninterruptible submit. Timed offer can
    // drop on interrupt, preserving the caller's interrupt status either way.
    int enqueue(T item, long timeoutNanos) {
      boolean interrupted = false;
      int lag;
      try {
        synchronized (this) {
          long start = timeoutNanos > 0 ? System.nanoTime() : 0L;
          while (!canceled && !finishing && queue.size() >= maxBufferCapacity) {
            try {
              if (timeoutNanos < 0) wait();
              else {
                long left = timeoutNanos - (System.nanoTime() - start);
                if (timeoutNanos == 0 || left <= 0) return -1;
                TimeUnit.NANOSECONDS.timedWait(this, left);
              }
            } catch (InterruptedException e) {
              interrupted = true;
              if (timeoutNanos >= 0) return -1;
            }
          }
          if (canceled || finishing) return 0;
          queue.addLast(item);
          lag = queue.size();
        }
      } finally {
        if (interrupted) Thread.currentThread().interrupt();
      }
      schedule();
      return lag;
    }

    void finish(Throwable error) {
      synchronized (this) {
        if (canceled || failure != null) return;
        finishing = true;
        failure = error;
        // Ordinary close retains queued elements until the subscriber requests
        // them. Exceptional close and invalid demand discard pending elements.
        if (error != null) queue.clear();
        notifyAll();
      }
      schedule();
    }

    void schedule() {
      synchronized (this) {
        if (draining || canceled) return;
        if (started && (queue.isEmpty() ? !finishing : demand == 0)) return;
        draining = true;
      }
      try {
        executor.execute(this);
      } catch (RuntimeException | Error error) {
        cancel();
        throw error;
      }
    }

    public void run() {
      for (;;) {
        T item = null;
        boolean opening;
        Throwable error = null;
        synchronized (this) {
          if (canceled) return;
          opening = !started;
          if (opening) {
            started = true;
          } else if (!queue.isEmpty() && demand > 0) {
            item = queue.removeFirst();
            if (demand != Long.MAX_VALUE) demand--;
            notifyAll();
          } else if (finishing && queue.isEmpty()) {
            canceled = true;
            error = failure;
          } else {
            draining = false;
            return;
          }
        }
        // No publisher or subscription monitor is held while calling user code.
        if (!opening && item == null) {
          removeSubscription(this);
          try {
            if (error == null) subscriber.onComplete();
            else subscriber.onError(error);
          } catch (Throwable ignored) {
            // A terminal callback cannot be followed by another signal.
          }
          return;
        }
        try {
          if (opening) subscriber.onSubscribe(this);
          else subscriber.onNext(item);
        } catch (Throwable problem) {
          if (!opening && exceptionHandler != null) {
            try { exceptionHandler.accept(subscriber, problem); }
            catch (Throwable ignored) { /* Preserve the original failure. */ }
          }
          finish(problem);
        }
      }
    }
  }
}
