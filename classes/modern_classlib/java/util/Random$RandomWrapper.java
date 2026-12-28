package java.util;

import java.io.NotSerializableException;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.util.random.RandomGenerator;
import java.util.stream.DoubleStream;
import java.util.stream.IntStream;
import java.util.stream.LongStream;

/** The Random.from view forwards overrides, including bulk operations and streams. */
final class Random$RandomWrapper extends Random implements RandomGenerator {
  private static final long serialVersionUID = 1L;
  private final RandomGenerator generator;

  static Random wrap(RandomGenerator generator) {
    Objects.requireNonNull(generator);
    return generator instanceof Random ? (Random) generator : new Random$RandomWrapper(generator);
  }

  private Random$RandomWrapper(RandomGenerator generator) {
    super(0L);
    this.generator = generator;
  }

  public void setSeed(long seed) {
    // The retained Random constructor calls setSeed before assigning our delegate.
    if (generator != null) throw new UnsupportedOperationException();
  }

  private void readObject(ObjectInputStream in) throws NotSerializableException {
    throw new NotSerializableException(getClass().getName());
  }

  private void writeObject(ObjectOutputStream out) throws NotSerializableException {
    throw new NotSerializableException(getClass().getName());
  }

  protected int next(int bits) {
    return generator.nextInt() >>> (32 - bits);
  }

  public String toString() {
    return "RandomWrapper[" + generator + "]";
  }

  public boolean isDeprecated() {
    return generator.isDeprecated();
  }

  public void nextBytes(byte[] bytes) {
    generator.nextBytes(bytes);
  }

  public boolean nextBoolean() {
    return generator.nextBoolean();
  }

  public int nextInt() {
    return generator.nextInt();
  }

  public int nextInt(int bound) {
    return generator.nextInt(bound);
  }

  public int nextInt(int origin, int bound) {
    return generator.nextInt(origin, bound);
  }

  public long nextLong() {
    return generator.nextLong();
  }

  public long nextLong(long bound) {
    return generator.nextLong(bound);
  }

  public long nextLong(long origin, long bound) {
    return generator.nextLong(origin, bound);
  }

  public float nextFloat() {
    return generator.nextFloat();
  }

  public float nextFloat(float bound) {
    return generator.nextFloat(bound);
  }

  public float nextFloat(float origin, float bound) {
    return generator.nextFloat(origin, bound);
  }

  public double nextDouble() {
    return generator.nextDouble();
  }

  public double nextDouble(double bound) {
    return generator.nextDouble(bound);
  }

  public double nextDouble(double origin, double bound) {
    return generator.nextDouble(origin, bound);
  }

  public double nextGaussian() {
    return generator.nextGaussian();
  }

  public double nextGaussian(double mean, double stddev) {
    return generator.nextGaussian(mean, stddev);
  }

  public double nextExponential() {
    return generator.nextExponential();
  }

  public IntStream ints() {
    return generator.ints();
  }

  public IntStream ints(long size) {
    return generator.ints(size);
  }

  public IntStream ints(int origin, int bound) {
    return generator.ints(origin, bound);
  }

  public IntStream ints(long size, int origin, int bound) {
    return generator.ints(size, origin, bound);
  }

  public LongStream longs() {
    return generator.longs();
  }

  public LongStream longs(long size) {
    return generator.longs(size);
  }

  public LongStream longs(long origin, long bound) {
    return generator.longs(origin, bound);
  }

  public LongStream longs(long size, long origin, long bound) {
    return generator.longs(size, origin, bound);
  }

  public DoubleStream doubles() {
    return generator.doubles();
  }

  public DoubleStream doubles(long size) {
    return generator.doubles(size);
  }

  public DoubleStream doubles(double origin, double bound) {
    return generator.doubles(origin, bound);
  }

  public DoubleStream doubles(long size, double origin, double bound) {
    return generator.doubles(size, origin, bound);
  }
}
