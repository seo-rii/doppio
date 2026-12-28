package java.util.concurrent;

import java.util.Objects;
import java.util.function.Predicate;

/** Bounds for replacement workers and idle waits on the retained work queues. */
final class DoppioForkPolicy {
  private final int spares;
  private final int minimum;
  private final Predicate<? super ForkJoinPool> saturate;
  private final long idle;

  DoppioForkPolicy(int parallelism, int maximum, int minimum,
                   Predicate<? super ForkJoinPool> saturate, long keepAlive, TimeUnit unit) {
    if (maximum < parallelism || keepAlive <= 0) throw new IllegalArgumentException();
    this.spares = Math.min(32767, maximum - parallelism);
    this.minimum = Math.max(0, Math.min(32767, minimum));
    this.saturate = saturate;
    this.idle = TimeUnit.MILLISECONDS.toNanos(Math.max(20, unit.toMillis(keepAlive)));
  }

  static boolean canBlock(DoppioForkPolicy policy, int total, int target, int active) {
    return total >= target && active > (policy == null ? 1 : policy.minimum);
  }

  static boolean full(DoppioForkPolicy policy, ForkJoinPool pool, int total, int target, int commonSpares) {
    if (total >= 32767) return true;
    if (policy != null) return total >= target + policy.spares;
    return pool == ForkJoinPool.commonPool() && total >= target + commonSpares;
  }

  static boolean saturated(DoppioForkPolicy policy, ForkJoinPool pool) {
    return policy != null && policy.saturate != null && policy.saturate.test(pool);
  }

  static long timeout(DoppioForkPolicy policy, int surplus) {
    return policy == null ? 2000000000L * (1 - Math.min(0, surplus)) : policy.idle;
  }

  static boolean fromWorker(ForkJoinPool pool, ForkJoinTask<?> task) {
    Objects.requireNonNull(task);
    if (pool.isShutdown()) throw new RejectedExecutionException();
    return ForkJoinTask.getPool() == pool;
  }

  static int validate(ForkJoinPool pool, int config, int target) {
    if (target < 1 || target > 32767) throw new IllegalArgumentException();
    if (pool == ForkJoinPool.commonPool() &&
        System.getProperty("java.util.concurrent.ForkJoinPool.common.parallelism") != null) {
      throw new UnsupportedOperationException("Cannot override System property");
    }
    return config & 0xffff;
  }

  // Both worker counts are signed offsets from the parallelism setting.
  // Preserve queue state and avoid carry between the two 16-bit fields.
  static long shifted(long control, int previous, int target) {
    int difference = previous - target;
    long active = (control >>> 48) + difference;
    long workers = (control >>> 32) + difference;
    return (active << 48) | ((workers & 0xffffL) << 32) | (control & 0xffffffffL);
  }

  static int configured(int previous, int target) {
    return (previous & ~0xffff) | target;
  }
}
