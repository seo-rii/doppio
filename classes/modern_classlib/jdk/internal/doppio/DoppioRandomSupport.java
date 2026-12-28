package jdk.internal.doppio;

import java.util.Objects;
import java.util.Spliterator;
import java.util.function.Consumer;
import java.util.random.RandomGenerator;
import java.util.random.RandomGenerator.SplittableGenerator;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

/** Common implementations for the generator defaults and explicit legacy overrides. */
public final class DoppioRandomSupport {
  private DoppioRandomSupport() {}

  public static void nextBytes(RandomGenerator generator, byte[] bytes) {
    int index = 0;
    while (index < bytes.length) {
      long value = generator.nextLong();
      for (int i = 0; i < 8 && index < bytes.length; i++) {
        bytes[index++] = (byte) value;
        value >>>= 8;
      }
    }
  }

  public static float nextFloat(RandomGenerator generator, float bound) {
    if (!(bound > 0.0f) || Float.isInfinite(bound)) {
      throw new IllegalArgumentException();
    }
    float value = generator.nextFloat() * bound;
    return value >= bound ? Math.nextDown(bound) : value;
  }

  // The Java 17 profile rejects overflowed widths. Modern releases allow
  // every ordered pair of finite endpoints, even when their width overflows.
  private static boolean allowWideRanges() {
    String release = System.getProperty("doppio.java.release");
    return "21".equals(release) || "25".equals(release);
  }

  public static float nextFloat(RandomGenerator generator, float origin, float bound) {
    float width = bound - origin;
    if (!(origin < bound) || !Float.isFinite(origin) || !Float.isFinite(bound)
        || (Float.isInfinite(width) && !allowWideRanges())) {
      throw new IllegalArgumentException();
    }
    float draw = generator.nextFloat();
    float value = Float.isInfinite(width)
        ? 2 * (draw * (bound / 2 - origin / 2) + origin / 2) : draw * width + origin;
    return value >= bound ? Math.nextDown(bound) : value;
  }

  public static double nextDouble(RandomGenerator generator, double bound) {
    if (!(bound > 0) || !Double.isFinite(bound)) {
      throw new IllegalArgumentException("bound must be finite and positive");
    }
    double value = generator.nextDouble() * bound;
    return value >= bound ? Math.nextDown(bound) : value;
  }

  public static void checkBounds(long size, double origin, double bound) {
    if (size < 0) throw new IllegalArgumentException("size must be non-negative");
    checkBounds(origin, bound);
  }

  public static void checkBounds(double origin, double bound) {
    if (!(origin < bound) || !Double.isFinite(origin) || !Double.isFinite(bound)
        || (Double.isInfinite(bound - origin) && !allowWideRanges())) {
      throw new IllegalArgumentException("bound must be greater than origin");
    }
  }

  public static double scale(double draw, double origin, double bound) {
    // The retained stream spliterators use an inverted range for unbounded draws.
    if (origin >= bound) return draw;
    double width = bound - origin;
    double value = Double.isInfinite(width)
        ? 2 * (draw * (bound / 2 - origin / 2) + origin / 2) : draw * width + origin;
    return value >= bound ? Math.nextDown(bound) : value;
  }

  public static Stream<SplittableGenerator> splits(SplittableGenerator target) {
    return splits(target, Long.MAX_VALUE, target);
  }

  public static Stream<SplittableGenerator> splits(SplittableGenerator target, long size) {
    return splits(target, size, target);
  }

  public static Stream<SplittableGenerator> splits(SplittableGenerator target, SplittableGenerator source) {
    return splits(target, Long.MAX_VALUE, source);
  }

  public static Stream<SplittableGenerator> splits(SplittableGenerator target, long size, SplittableGenerator source) {
    if (size < 0) throw new IllegalArgumentException("size must be non-negative");
    Objects.requireNonNull(source, "source should be non-null");
    return StreamSupport.stream(new Splits(target, size, source), false);
  }

  private static final class Splits implements Spliterator<SplittableGenerator> {
    private final SplittableGenerator target;
    private final SplittableGenerator source;
    private long remaining;

    Splits(SplittableGenerator target, long size, SplittableGenerator source) {
      this.target = target;
      this.source = source;
      this.remaining = size;
    }

    public int characteristics() {
      return SIZED | SUBSIZED | IMMUTABLE | NONNULL;
    }

    public long estimateSize() {
      return remaining;
    }

    public Spliterator<SplittableGenerator> trySplit() {
      long size = remaining >>> 1;
      if (size == 0) return null;
      remaining -= size;
      return new Splits(target, size, source.split());
    }

    public boolean tryAdvance(Consumer<? super SplittableGenerator> action) {
      Objects.requireNonNull(action);
      if (remaining == 0) return false;
      remaining--;
      action.accept(target.split(source));
      return true;
    }
  }
}
