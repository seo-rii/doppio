package java.util.concurrent;

/** Default observations are shared by retained task and executor implementations. */
public interface Future<V> {
  boolean cancel(boolean mayInterruptIfRunning);
  boolean isCancelled();
  boolean isDone();
  V get() throws InterruptedException, ExecutionException;
  V get(long timeout, TimeUnit unit) throws InterruptedException, ExecutionException, TimeoutException;

  enum State { RUNNING, SUCCESS, FAILED, CANCELLED }

  // Callers establish completion first. A Future implementation may still
  // check interruption in get(). Preserve that interruption across a retry.
  private V completedValue() throws ExecutionException {
    boolean interrupted = false;
    try {
      for (;;) {
        try {
          return get();
        } catch (InterruptedException retry) {
          interrupted = true;
        }
      }
    } finally {
      if (interrupted) Thread.currentThread().interrupt();
    }
  }

  default V resultNow() {
    if (!isDone()) throw new IllegalStateException("Task has not completed");
    try {
      return completedValue();
    } catch (CancellationException cancelled) {
      throw new IllegalStateException("Task was cancelled");
    } catch (ExecutionException failed) {
      throw new IllegalStateException("Task completed with exception");
    }
  }

  default Throwable exceptionNow() {
    if (!isDone()) throw new IllegalStateException("Task has not completed");
    if (isCancelled()) throw new IllegalStateException("Task was cancelled");
    try {
      completedValue();
      throw new IllegalStateException("Task completed with a result");
    } catch (ExecutionException failure) {
      return failure.getCause();
    }
  }

  default State state() {
    if (!isDone()) return State.RUNNING;
    if (isCancelled()) return State.CANCELLED;
    try {
      completedValue();
      return State.SUCCESS;
    } catch (ExecutionException failure) {
      return State.FAILED;
    }
  }
}
