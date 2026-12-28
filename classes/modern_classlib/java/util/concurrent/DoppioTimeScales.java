package java.util.concurrent;

/** Integral TimeUnit arithmetic, separate from the Duration/BigInteger path. */
final class DoppioTimeScales {
  // Enum order is part of the retained TimeUnit contract.
  private static final long[] NANOS = {
      1L, 1_000L, 1_000_000L, 1_000_000_000L, 60_000_000_000L, 3_600_000_000_000L, 86_400_000_000_000L
  };

  private DoppioTimeScales() {}

  static long convert(TimeUnit target, long value, TimeUnit source) {
    return toUnit(source, value, target.ordinal());
  }

  static long toUnit(TimeUnit source, long value, int target) {
    long from = NANOS[source.ordinal()], to = NANOS[target];
    if (from == to) return value;
    if (from < to) return value / (to / from);
    long multiplier = from / to;
    if (value > Long.MAX_VALUE / multiplier) return Long.MAX_VALUE;
    if (value < Long.MIN_VALUE / multiplier) return Long.MIN_VALUE;
    return value * multiplier;
  }

  static int excessNanos(TimeUnit unit, long value, long millis) {
    if (unit == TimeUnit.NANOSECONDS) return (int)(value - millis * 1_000_000L);
    if (unit == TimeUnit.MICROSECONDS) return (int)((value - millis * 1_000L) * 1_000L);
    return 0;
  }
}
