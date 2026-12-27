package classes.modern_test;

import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** Invoke the released API through both Future and concrete task references. */
public final class FutureObservations {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  private static void unavailable(Runnable query) {
    try {
      query.run();
      throw new AssertionError("unexpected result");
    } catch (IllegalStateException expected) {}
  }

  private static void unsupported(Runnable query) {
    try {
      query.run();
      throw new AssertionError("minimal stage exposed a Future method");
    } catch (UnsupportedOperationException expected) {}
  }

  private static void running(Future<?> task) {
    check(task.state() == Future.State.RUNNING);
    unavailable(task::resultNow);
    unavailable(task::exceptionNow);
  }

  private static void success(Future<?> task, Object owner) {
    check(task.state() == Future.State.SUCCESS && task.resultNow() == owner);
    unavailable(task::exceptionNow);
  }

  private static void failure(Future<?> task, Throwable cause) {
    check(task.state() == Future.State.FAILED && task.exceptionNow() == cause);
    unavailable(task::resultNow);
  }

  private static void cancelled(Future<?> task) {
    check(task.cancel(false));
    check(task.state() == Future.State.CANCELLED);
    unavailable(task::resultNow);
    unavailable(task::exceptionNow);
  }

  private static void tasks() throws Exception {
    check(Arrays.toString(Future.State.values()).equals("[RUNNING, SUCCESS, FAILED, CANCELLED]"));
    for (String method : new String[]{"state", "resultNow", "exceptionNow"})
      check(Future.class.getMethod(method).isDefault());
    Object value = new Object();
    FutureTask<Object> ok = new FutureTask<>(() -> value);
    running(ok);
    ok.run();
    success(ok, value);
    check(ok.state() == Future.State.SUCCESS && ok.resultNow() == value);
    Exception cause = new Exception("failed");
    FutureTask<Object> failed = new FutureTask<>(() -> { throw cause; });
    failed.run();
    failure(failed, cause);
    check(failed.exceptionNow() == cause);
    cancelled(new FutureTask<>(() -> value));
    System.out.println("TASK|states=4|defaults=3|identity=true|concrete=true");
  }

  private static void stages() {
    CompletableFuture<String> pending = new CompletableFuture<>();
    running(pending);
    cancelled(pending);
    check(pending.state() == Future.State.CANCELLED);
    success(CompletableFuture.completedFuture(null), null);
    Exception cause = new Exception("root");
    CompletableFuture<Object> failed = CompletableFuture.failedFuture(new CompletionException(cause));
    failure(failed, cause);
    check(failed.exceptionNow() == cause);
    Future<?> minimal = (Future<?>) CompletableFuture.completedStage("value");
    unsupported(minimal::state);
    unsupported(minimal::resultNow);
    unsupported(minimal::exceptionNow);
    System.out.println("STAGE|states=4|null=true|unwrapped=true|minimal=3");
  }

  /** A completed implementation may check for interruption before returning. */
  private static final class Retry implements Future<Object> {
    boolean done;
    int calls;
    Throwable failure;
    public boolean isDone() { return done; }
    public boolean isCancelled() { return false; }
    public boolean cancel(boolean interrupt) { throw new AssertionError(); }
    public Object get(long time, TimeUnit unit) { throw new AssertionError(); }
    public Object get() throws InterruptedException, ExecutionException {
      if (!done) throw new AssertionError("blocking read of pending future");
      calls++;
      if (Thread.interrupted()) throw new InterruptedException();
      if (failure != null) throw new ExecutionException(failure);
      return this;
    }
  }

  private static void defaults() {
    Retry test = new Retry();
    running(test);
    check(test.calls == 0);
    test.done = true;
    Thread.currentThread().interrupt();
    check(test.resultNow() == test && Thread.interrupted());
    test.failure = new Exception();
    Thread.currentThread().interrupt();
    check(test.state() == Future.State.FAILED && Thread.interrupted());
    Thread.currentThread().interrupt();
    check(test.exceptionNow() == test.failure && Thread.interrupted());
    check(test.calls == 6);
    System.out.println("DEFAULTS|pendingReads=0|interruptRestored=3|completedReads=6");
  }

  private static void executor() throws Exception {
    Object result = new Object();
    Exception cause = new Exception();
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      Future<Object> task = pool.submit(() -> {
        check(Thread.currentThread().isVirtual());
        return result;
      });
      check(task.get() == result);
      success(task, result);
      Future<Object> failed = pool.submit(() -> { throw cause; });
      try {
        failed.get();
        throw new AssertionError();
      } catch (ExecutionException expected) {
        check(expected.getCause() == cause);
      }
      failure(failed, cause);
    }
    System.out.println("EXECUTOR|virtual=true|success=identical|failure=identical");
  }

  public static void main(String[] args) throws Exception {
    tasks();
    stages();
    defaults();
    executor();
  }
}
