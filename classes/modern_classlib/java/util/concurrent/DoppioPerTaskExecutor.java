package java.util.concurrent;

import java.lang.Thread$DoppioBuilders;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/** A single-use guest thread for each accepted task. No carrier-local state is shared. */
public final class DoppioPerTaskExecutor extends AbstractExecutorService implements AutoCloseable {
  private final ThreadFactory factory;
  private final Set<Thread> active = new HashSet<>();
  private boolean shutdown;

  private DoppioPerTaskExecutor(ThreadFactory factory) {
    this.factory = Objects.requireNonNull(factory);
  }

  public static ExecutorService newThreadPerTaskExecutor(ThreadFactory factory) {
    return new DoppioPerTaskExecutor(factory);
  }

  public static ExecutorService newVirtualThreadPerTaskExecutor() {
    return newThreadPerTaskExecutor(Thread$DoppioBuilders.virtualFactory());
  }

  private void checkRunning() {
    if (shutdown) throw new RejectedExecutionException();
  }

  @Override
  public void execute(Runnable task) {
    Objects.requireNonNull(task);
    synchronized (this) { checkRunning(); }
    Thread worker = factory.newThread(() -> {
      try {
        task.run();
      } finally {
        completed(Thread.currentThread());
      }
    });
    if (worker == null) throw new RejectedExecutionException();
    synchronized (this) {
      checkRunning();
      if (!active.add(worker)) throw new RejectedExecutionException();
      try {
        worker.start();
      } catch (RuntimeException | Error failure) {
        completed(worker);
        throw failure;
      }
    }
  }

  private synchronized void completed(Thread worker) {
    active.remove(worker);
    if (isTerminated()) notifyAll();
  }

  @Override
  public synchronized void shutdown() {
    shutdown = true;
    if (active.isEmpty()) notifyAll();
  }

  @Override
  public List<Runnable> shutdownNow() {
    Thread[] snapshot;
    synchronized (this) {
      shutdown();
      snapshot = active.toArray(new Thread[0]);
    }
    for (Thread worker : snapshot) worker.interrupt();
    return Collections.emptyList();
  }

  @Override public synchronized boolean isShutdown() { return shutdown; }
  @Override public synchronized boolean isTerminated() { return shutdown && active.isEmpty(); }

  @Override
  public synchronized boolean awaitTermination(long timeout, TimeUnit unit) throws InterruptedException {
    long remaining = unit.toNanos(timeout);
    while (!isTerminated()) {
      if (remaining <= 0) return false;
      long start = System.nanoTime();
      TimeUnit.NANOSECONDS.timedWait(this, remaining);
      remaining -= System.nanoTime() - start;
    }
    return true;
  }

  @Override public void close() { close(this); }

  public static void close(ExecutorService executor) {
    if (executor.isTerminated()) return;
    executor.shutdown();
    boolean interrupted = false;
    while (!executor.isTerminated()) {
      try {
        executor.awaitTermination(1, TimeUnit.DAYS);
      } catch (InterruptedException e) {
        if (!interrupted) executor.shutdownNow();
        interrupted = true;
      }
    }
    if (interrupted) Thread.currentThread().interrupt();
  }
}
