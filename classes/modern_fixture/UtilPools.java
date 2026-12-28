package classes.modern_test;

import java.util.concurrent.*;
import java.util.function.Predicate;
import static java.util.concurrent.TimeUnit.*;

public class UtilPools {
  static ForkJoinPool create(int max, int minimum, long keepAlive, Predicate<ForkJoinPool> saturate) {
    return new ForkJoinPool(1, ForkJoinPool.defaultForkJoinWorkerThreadFactory, null, true,
        0, max, minimum, saturate, keepAlive, SECONDS);
  }
  static String error(Runnable action) {
    try {
      action.run();
      return "none";
    } catch (RuntimeException expected) {
      return expected.getClass().getSimpleName();
    }
  }
  static class Blocker implements ForkJoinPool.ManagedBlocker {
    boolean done;
    public boolean isReleasable() { return done; }
    public boolean block() { return done = true; }
  }
  public static void main(String... args) throws Exception {
    System.out.println("bounds=" + error(() -> create(0, 1, 1, null)) + "/" + error(() -> create(1, 1, 0, null)));
    var pool = create(3, 1, 4, null);
    try {
      System.out.println("settings=" + pool.getAsyncMode() + "/" + pool.getParallelism() + "/"
          + pool.setParallelism(2) + "/" + pool.getParallelism() + "/" + pool.getPoolSize());
      System.out.println("invalid=" + error(() -> pool.setParallelism(0)) + "/"
          + error(() -> pool.setParallelism(32768)) + "/" + error(() -> pool.externalSubmit(null))
          + "/" + error(() -> pool.lazySubmit(null)));
      var next = ForkJoinTask.adapt(() -> 5);
      var release = new CountDownLatch(1);
      var kick = ForkJoinTask.adapt(() -> release.await(5, SECONDS) ? 8 : -1);
      boolean external = pool.externalSubmit(kick) == kick;
      boolean lazy = pool.lazySubmit(next) == next;
      release.countDown();
      System.out.println("submissions=" + lazy + "/" + external
          + "/" + next.get(5, SECONDS) + "/" + kick.get(5, SECONDS));
      System.out.println("resized=" + pool.setParallelism(1) + "/" + pool.getParallelism() + "/" + pool.getAsyncMode());
      ForkJoinTask<Integer> inner = ForkJoinTask.adapt(() -> {
        ForkJoinTask<Integer> child = ForkJoinTask.adapt(() -> 19);
        return pool.lazySubmit(child).join() + 2;
      });
      System.out.println("nested=" + pool.externalSubmit(inner).get(5, SECONDS));
    } finally {
      pool.shutdownNow();
    }
    System.out.println("shutdown=" + error(() -> pool.lazySubmit(ForkJoinTask.adapt(() -> 9))));

    for (int i = 0; i < 3; i++) {
      boolean allow = i == 1;
      int[] calls = {0};
      var bounded = create(1, i == 2 ? 0 : 1, 1, p -> { calls[0]++; return allow; });
      try {
        var run = bounded.submit(() -> {
          try {
            ForkJoinPool.managedBlock(new Blocker());
            return "ok";
          } catch (RejectedExecutionException expected) {
            return "rejected";
          }
        });
        System.out.println("saturation=" + run.get(5, SECONDS) + "/" + calls[0]);
      } finally {
        bounded.shutdownNow();
      }
    }
  }
}
