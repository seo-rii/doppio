package classes.modern_test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.io.ObjectStreamClass;
import java.util.Arrays;
import java.util.Random;
import java.util.Spliterator;
import java.util.SplittableRandom;
import java.util.concurrent.ThreadLocalRandom;
import java.util.random.RandomGenerator;
import java.util.random.RandomGenerator.SplittableGenerator;
import java.util.random.RandomGeneratorFactory;
import java.util.stream.DoubleStream;
import java.util.stream.IntStream;
import java.util.stream.LongStream;
import java.util.stream.Stream;

public class RandomAdoption {
  static class Derived extends Random {
    Derived() { super(0L); }
    protected int next(int bits) { return bits; }
    public long nextLong() { return 47L; }
    public float nextFloat() { return 0.25f; }
  }

  static class Custom implements RandomGenerator {
    int draws;
    public boolean isDeprecated() { return true; }
    public void nextBytes(byte[] bytes) { bytes[0] = 42; }
    public long nextLong() { return ++draws; }
    public long nextLong(long origin, long bound) { return bound - 1; }
    public int nextInt(int bound) { return bound - 1; }
    public int nextInt(int origin, int bound) { return origin + 1; }
    public float nextFloat(float bound) { return bound / 2; }
    public double nextDouble(double origin, double bound) { return origin + 2; }
    public double nextGaussian() { return 3; }
    public double nextGaussian(double mean, double stddev) { return mean + 3; }
    public double nextExponential() { return 5; }
    public IntStream ints(long size) { return IntStream.of(11, 13); }
    public LongStream longs(long a, long b) { return LongStream.of(a, b - 1); }
    public DoubleStream doubles() { return DoubleStream.of(17, 19); }
    public String toString() { return "custom"; }
  }

  static String failure(Runnable task) {
    try {
      task.run();
      return "none";
    } catch (RuntimeException e) {
      return e.getClass().getSimpleName();
    }
  }

  static String sample(RandomGenerator g) {
    byte[] bytes = new byte[11];
    g.nextBytes(bytes);
    return Arrays.hashCode(bytes) + "/" + g.nextLong() + "/" + g.nextInt(-57, 19)
        + "/" + g.nextLong(0x7abcdeff12345678L) + "/" + g.nextLong(-500, 524)
        + "/" + Float.floatToIntBits(g.nextFloat(31)) + "/" + Float.floatToIntBits(g.nextFloat(-6, 9))
        + "/" + Double.doubleToLongBits(g.nextDouble(-4, 1)) + "/" + g.nextBoolean()
        + "/" + g.longs(3).sum() + "/" + g.ints(3, -20, 20).sum() + "/" + g.nextInt();
  }

  static void sequences() {
    Random legacy = new Random(42L);
    SplittableRandom splittable = new SplittableRandom(42L);
    System.out.println("types=" + RandomGenerator.class.isAssignableFrom(Random.class) + "/"
        + SplittableGenerator.class.isAssignableFrom(SplittableRandom.class) + "/"
        + RandomGenerator.class.isAssignableFrom(ThreadLocalRandom.class));
    String initial = sample(legacy);
    legacy.setSeed(42L);
    System.out.println("random=" + initial + "/" + initial.equals(sample(legacy)));
    String split = sample(splittable);
    System.out.println("splittable=" + split);
    var first = RandomGeneratorFactory.of("Random").create(42L);
    var second = RandomGeneratorFactory.of("SplittableRandom").create(42L);
    System.out.println("factory=" + (first.getClass() == Random.class) + "/" + initial.equals(sample(first))
        + "/" + (second.getClass() == SplittableRandom.class) + "/" + split.equals(sample(second)));
    Derived derived = new Derived();
    RandomGenerator asGenerator = derived;
    System.out.println("override=" + (Random.from(asGenerator) == derived) + "/" + asGenerator.nextInt()
        + "/" + asGenerator.nextLong(16) + "/" + (int) asGenerator.nextFloat(12));
  }

  static void view() {
    Custom source = new Custom();
    Random v = Random.from(source);
    byte[] bytes = new byte[2];
    v.nextBytes(bytes);
    System.out.println("view=" + v + "/" + (v == Random.from(v)) + "/" + v.isDeprecated()
        + "/" + bytes[0] + "/" + v.nextInt(15) + "/" + v.nextInt(7, 16)
        + "/" + v.nextLong(3, 14) + "/" + (int) v.nextFloat(40) + "/" + (int) v.nextDouble(6, 16)
        + "/" + (int) v.nextGaussian() + "/" + (int) v.nextGaussian(12, 2) + "/" + (int) v.nextExponential());
    System.out.println("forward=" + v.ints(2).sum() + "/" + v.longs(10, 20).sum()
        + "/" + (int) v.doubles().sum() + "/" + source.draws + "/" + v.nextLong() + "/" + source.nextLong());
    System.out.println("reseed=" + failure(() -> v.setSeed(21)) + "/" + failure(() -> Random.from(null)));
    SplittableRandom original = new SplittableRandom(-73L);
    System.out.println("shared=" + sample(Random.from(original)) + "/" + original.nextLong());
  }

  static String children(Stream<? extends RandomGenerator> stream) {
    return Arrays.toString(stream.limit(3).mapToLong(g -> g.nextLong()).toArray());
  }

  static void splits() {
    SplittableRandom target = new SplittableRandom(123), source = new SplittableRandom(456);
    SplittableGenerator bridge = target;
    System.out.println("children=" + target.split().nextLong() + "/" + bridge.split().nextLong()
        + "/" + target.split(source).nextLong() + "/" + bridge.split(source).nextLong()
        + "/" + target.nextLong() + "/" + source.nextLong());
    Stream<SplittableGenerator> lazy = target.splits(3, source);
    System.out.println("streams=" + source.nextLong() + "/" + children(lazy) + "/" + children(target.splits(source))
        + "/" + children(target.splits(3)) + "/" + children(target.splits()) + "/" + source.nextLong());
    System.out.println("rngs=" + children(bridge.rngs()) + "/" + children(bridge.rngs(3)) + "/" + target.nextLong());
    Spliterator<SplittableGenerator> all = target.splits().spliterator();
    Spliterator<SplittableGenerator> rest = bridge.splits(7).spliterator();
    Spliterator<SplittableGenerator> prefix = rest.trySplit();
    System.out.println("sizes=" + all.getExactSizeIfKnown() + "/" + all.characteristics() + "/"
        + prefix.getExactSizeIfKnown() + "/" + rest.getExactSizeIfKnown() + "/" + target.splits(0).count());
    System.out.println("invalid=" + failure(() -> target.split(null)) + "/" + failure(() -> bridge.splits(-1, null))
        + "/" + failure(() -> bridge.splits(0, null)) + "/" + failure(() -> bridge.splits(null))
        + "/" + failure(() -> target.nextBytes(null)) + "/" + failure(() -> bridge.rngs(-1)));
  }

  static void partition(SplittableRandom target, SplittableRandom source) {
    var tail = target.splits(7, source).spliterator();
    var head = tail.trySplit();
    System.out.print("partition=" + target.nextLong() + "/" + source.nextLong());
    head.tryAdvance(g -> System.out.print("/" + g.nextLong() + "/" + g.nextLong()));
    tail.tryAdvance(g -> System.out.print("/" + g.nextLong() + "/" + g.nextLong()));
    System.out.println("/" + target.nextLong() + "/" + source.nextLong());
  }

  static void serialized() throws Exception {
    Random original = new Random(5L);
    original.nextGaussian();
    var bytes = new ByteArrayOutputStream();
    try (var out = new ObjectOutputStream(bytes)) {
      out.writeObject(original);
    }
    try (var in = new ObjectInputStream(new ByteArrayInputStream(bytes.toByteArray()))) {
      Random copy = (Random) in.readObject();
      System.out.println("serialized=" + (original.nextGaussian() == copy.nextGaussian())
          + "/" + (original.nextInt() == copy.nextInt())
          + "/" + ObjectStreamClass.lookup(Random.class).getSerialVersionUID());
    }
  }

  static void ranges() {
    for (RandomGenerator generator : new RandomGenerator[]{new Random(86L), new SplittableRandom(86L)}) {
      double m = Double.MAX_VALUE;
      int x = Float.floatToIntBits(generator.nextFloat(-Float.MAX_VALUE, Float.MAX_VALUE));
      long y = Double.doubleToLongBits(generator.nextDouble(-m, m));
      long z = generator.doubles(4L, -m, m).mapToLong(v -> Double.doubleToLongBits(v)).sum();
      System.out.println("wide=" + x + "/" + y + "/" + z + "/" + generator.nextLong()
          + "/" + failure(() -> generator.doubles(0L, 0, Double.POSITIVE_INFINITY))
          + "/" + failure(() -> generator.nextDouble(Double.NEGATIVE_INFINITY, 3))
          + "/" + failure(() -> generator.nextDouble(Double.POSITIVE_INFINITY)));
    }
    RandomGenerator local = ThreadLocalRandom.current();
    double wide = local.nextDouble(-Double.MAX_VALUE, Double.MAX_VALUE);
    System.out.println("bounds=" + Double.isFinite(wide) + "/"
        + failure(() -> local.doubles(Double.NEGATIVE_INFINITY, 0)) + "/"
        + failure(() -> local.nextDouble(Double.POSITIVE_INFINITY)) + "/"
        + failure(() -> local.nextDouble(3.0, 3.0)));
  }

  static void threadLocal() {
    ThreadLocalRandom local = ThreadLocalRandom.current();
    RandomGenerator view = local;
    boolean bounded = true;
    for (int i = 0; i < 64; i++) {
      float a = local.nextFloat(2), b = view.nextFloat(-9, -6);
      bounded &= a >= 0 && a < 2 && b >= -9 && b < -6;
    }
    System.out.println("local=" + (Random.from(local) == local) + "/" + bounded
        + "/" + failure(() -> local.nextFloat(0)) + "/" + failure(() -> view.nextFloat(Float.NaN, 2))
        + "/" + failure(() -> local.nextFloat(Float.POSITIVE_INFINITY)) + "/" + failure(() -> local.setSeed(4L)));
  }

  public static void main(String[] args) throws Exception {
    sequences();
    view();
    splits();
    partition(new SplittableRandom(29L), new SplittableRandom(76L));
    var generator = new SplittableRandom(55L);
    partition(generator, generator);
    serialized();
    ranges();
    threadLocal();
  }
}
