package classes.modern_test;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import static java.util.concurrent.TimeUnit.*;

public class UtilScheduling {
  static String invalid(Runnable action) {
    try {
      action.run();
      return "none";
    } catch (RuntimeException ex) { return ex.getClass().getSimpleName(); }
  }
  public static void main(String... args) throws Exception {
    ForkJoinPool pool = new ForkJoinPool(2);
    ScheduledExecutorService scheduler = pool;
    try {
      System.out.println("invalid=" + invalid(() -> scheduler.scheduleAtFixedRate(() -> {}, 0, 0, SECONDS))
          + "/" + invalid(() -> scheduler.scheduleWithFixedDelay(() -> {}, 0, -1, SECONDS)));
      var later = scheduler.schedule(() -> "late", 30, SECONDS);
      long end = System.nanoTime() + SECONDS.toNanos(3);
      while (pool.getDelayedTaskCount() == 0 && System.nanoTime() < end) Thread.sleep(5);
      System.out.println("pending=" + (later instanceof ForkJoinTask<?>) + "/" + pool.getDelayedTaskCount()
          + "/" + (later.getDelay(MILLISECONDS) > 0) + "/" + later.cancel(false) + "/" + later.isCancelled());

      var callable = scheduler.schedule(() -> ForkJoinTask.getPool() == pool, 15, MILLISECONDS);
      AtomicInteger calls = new AtomicInteger();
      var action = scheduler.schedule((Runnable) calls::incrementAndGet, -1, MILLISECONDS);
      System.out.println("one=" + callable.get(5, SECONDS) + "/" + action.get(5, SECONDS) + "/" + calls.get());
      for (boolean fixedRate : new boolean[]{true, false}) {
        CountDownLatch ran = new CountDownLatch(2);
        Runnable tick = () -> { if (ForkJoinTask.getPool() == pool) ran.countDown(); };
        var recurring = fixedRate ? scheduler.scheduleAtFixedRate(tick, 1, 20, MILLISECONDS)
            : scheduler.scheduleWithFixedDelay(tick, 1, 20, MILLISECONDS);
        System.out.println("recurring=" + ran.await(5, SECONDS) + "/" + recurring.cancel(false)
            + "/" + recurring.isCancelled());
      }
      var failed = scheduler.scheduleAtFixedRate(() -> { throw new ArithmeticException(); }, 1, 10, MILLISECONDS);
      try {
        failed.get(5, SECONDS);
      } catch (ExecutionException expected) {
        System.out.println("failure=" + expected.getCause().getClass().getName() + "/" + failed.isDone());
      }

      Thread.currentThread().interrupt();
      List<Future<Integer>> values = pool.invokeAllUninterruptibly(List.of(() -> 3, () -> 4));
      System.out.println("all=" + Thread.interrupted() + "/" + values.get(0).get() + "/" + values.get(1).get());
      var fast = pool.submitWithTimeout(() -> 7, 20, SECONDS, null);
      System.out.println("fast=" + fast.get(5, SECONDS));
      Callable<Integer> slow = () -> { Thread.sleep(3000); return -1; };
      var expired = pool.submitWithTimeout(slow, 100, MILLISECONDS, null);
      try {
        expired.get(5, SECONDS);
      } catch (CancellationException expected) {
        System.out.println("expired=" + expired.isCancelled());
      }
      var custom = pool.submitWithTimeout(slow, 100, MILLISECONDS, task -> task.complete(99));
      System.out.println("fallback=" + custom.get(5, SECONDS));

      var last = pool.schedule(() -> 15, 80, MILLISECONDS);
      pool.shutdown();
      System.out.println("graceful=" + pool.isShutdown() + "/" + last.get(5, SECONDS)
          + "/" + pool.awaitTermination(5, SECONDS));
      System.out.println("closed=" + invalid(() -> pool.schedule(() -> 5, 2, SECONDS)));
    } finally {
      pool.shutdownNow();
    }
    var cancelled = new ForkJoinPool(1);
    try {
      cancelled.cancelDelayedTasksOnShutdown();
      var work = cancelled.schedule(() -> 10, 30, SECONDS);
      cancelled.shutdown();
      System.out.println("abandon=" + cancelled.awaitTermination(5, SECONDS) + "/" + work.isCancelled());
    } finally {
      cancelled.shutdownNow();
    }
  }
}
