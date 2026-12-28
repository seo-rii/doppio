package classes.modern_test;

import java.util.concurrent.*;
import static java.util.concurrent.TimeUnit.*;

public class UtilJoins {
  static final class Worker extends ForkJoinWorkerThread {
    Worker(ThreadGroup group, ForkJoinPool pool, boolean preserve) { super(group, pool, preserve); }
  }

  static final class Pull extends RecursiveTask<Boolean> {
    protected Boolean compute() { return pollSubmission() == null; }
  }

  public static void main(String... args) throws Exception {
    var task = ForkJoinTask.adaptInterruptible(() -> 7);
    System.out.println("pending=" + task.quietlyJoin(-1, SECONDS) + "/"
        + task.quietlyJoinUninterruptibly(0, NANOSECONDS) + "/" + new Pull().invoke());
    Thread.currentThread().interrupt();
    try {
      task.quietlyJoin(1, NANOSECONDS);
    } catch (InterruptedException expected) {
      System.out.println("interrupted=" + Thread.interrupted());
    }
    Thread.currentThread().interrupt();
    System.out.println("retry=" + task.quietlyJoinUninterruptibly(1, MILLISECONDS) + "/" + Thread.interrupted());
    System.out.println("done=" + task.invoke() + "/" + task.quietlyJoin(0, SECONDS)
        + "/" + task.quietlyJoinUninterruptibly(-1, SECONDS));
    task.reinitialize();
    System.out.println("cancel=" + task.cancel(true) + "/" + task.quietlyJoin(1, SECONDS));
    var failure = ForkJoinTask.adaptInterruptible(() -> { throw new IllegalStateException("boom"); });
    failure.quietlyInvoke();
    System.out.println("failed=" + failure.quietlyJoin(0, HOURS) + "/" + failure.getException().getClass().getName());

    var group = new ThreadGroup("workers");
    var local = new InheritableThreadLocal<Integer>();
    local.set(6);
    for (boolean preserve : new boolean[]{false, true}) {
      var pool = new ForkJoinPool(1, p -> new Worker(group, p, preserve), null, false);
      try {
        var submitted = ForkJoinTask.adaptInterruptible(() -> {
          Worker w = (Worker) Thread.currentThread();
          return (w.getPool() == pool) + "/" + (w.getThreadGroup() == group) + "/"
              + w.getQueuedTaskCount() + "/" + local.get();
        });
        pool.submit(submitted);
        System.out.println("worker=" + submitted.quietlyJoin(5, SECONDS) + "/" + submitted.get(5, SECONDS));
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch stopped = new CountDownLatch(1);
        var blocked = ForkJoinTask.adaptInterruptible(() -> {
          started.countDown();
          try {
            Thread.sleep(5000);
          } catch (InterruptedException ex) {
            stopped.countDown();
          }
          return 7;
        });
        pool.submit(blocked);
        System.out.println("interrupt=" + started.await(5, SECONDS) + "/" + blocked.cancel(true)
            + "/" + stopped.await(5, SECONDS) + "/" + blocked.isCancelled());
      } finally {
        pool.shutdownNow();
      }
    }
  }
}
