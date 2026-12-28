package java.util.concurrent;

import java.util.Objects;

/** Timed joins and interruptible adapters shared by fork/join submission paths. */
final class DoppioJoins {
  private DoppioJoins() {}

  static ForkJoinTask<?> pollSubmission() {
    ForkJoinPool pool = ForkJoinTask.getPool();
    return pool == null ? null : pool.pollSubmission();
  }

  static boolean quietlyJoin(ForkJoinTask<?> task, long timeout, TimeUnit unit) throws InterruptedException {
    long nanos = unit.toNanos(timeout);
    if (task.isDone()) return true;
    if (Thread.interrupted()) throw new InterruptedException();
    if (nanos <= 0) return false;
    try {
      task.get(nanos, TimeUnit.NANOSECONDS);
      return true;
    } catch (TimeoutException elapsed) {
      return false;
    } catch (CancellationException | ExecutionException completed) {
      return true;
    }
  }

  static boolean quietlyJoinUninterruptibly(ForkJoinTask<?> task, long timeout, TimeUnit unit) {
    long remaining = unit.toNanos(timeout);
    long deadline = System.nanoTime() + remaining;
    boolean interrupted = false;
    try {
      while (remaining > 0) {
        try {
          return quietlyJoin(task, remaining, TimeUnit.NANOSECONDS);
        } catch (InterruptedException retry) {
          interrupted = true;
          remaining = deadline - System.nanoTime();
        }
      }
      return task.isDone();
    } finally {
      if (interrupted) Thread.currentThread().interrupt();
    }
  }

  static <T> ForkJoinTask<T> adaptInterruptible(Callable<? extends T> work) {
    return new Adapted<>(work);
  }

  static <T> ForkJoinTask<T> adaptInterruptible(Runnable work, T result) {
    return new Adapted<>(Executors.callable(work, result));
  }

  static ForkJoinTask<?> adaptInterruptible(Runnable work) {
    return adaptInterruptible(work, null);
  }

  static class Adapted<T> extends ForkJoinTask<T> implements RunnableFuture<T> {
    private static final long serialVersionUID = 1L;
    final Callable<? extends T> work;
    private transient Thread runner;
    private T result;

    Adapted(Callable<? extends T> work) {
      this.work = Objects.requireNonNull(work);
    }

    public T getRawResult() { return result; }
    protected void setRawResult(T value) { result = value; }
    public void run() { quietlyInvoke(); }

    final synchronized void interruptRunner() {
      if (runner != null) runner.interrupt();
    }

    public boolean cancel(boolean interrupt) {
      boolean wasDone = isDone();
      boolean cancelled = super.cancel(interrupt);
      if (cancelled && !wasDone && interrupt) interruptRunner();
      return cancelled;
    }

    @SuppressWarnings("unchecked")
    private static <E extends Throwable> void rethrow(Throwable failure) throws E {
      throw (E) failure;
    }

    protected boolean exec() {
      Thread.interrupted();
      synchronized (this) {
        if (isDone() || runner != null) return false;
        runner = Thread.currentThread();
      }
      try {
        T value = work.call();
        if (!isDone()) setRawResult(value);
        return true;
      } catch (RuntimeException ex) {
        throw ex;
      } catch (Exception ex) {
        if (Integer.getInteger("doppio.java.release", 17) < 25) throw new RuntimeException(ex);
        Adapted.<RuntimeException>rethrow(ex);
        throw new AssertionError();
      } finally {
        synchronized (this) { runner = null; }
      }
    }
  }
}
