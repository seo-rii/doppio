package classes.modern_test;

import java.util.Arrays;
import java.util.Random;
import java.util.SplittableRandom;
import java.util.random.RandomGenerator;

public class EquiValues {
  static class Edges implements RandomGenerator {
    int draws;
    long count;
    public long nextLong() { throw new AssertionError("unbounded draw"); }
    public long nextLong(long n) {
      count = n;
      int i = draws++;
      return i == 0 ? 0 : i == 1 ? n - 1 : n / 2;
    }
  }

  static String grid(double a, double b, boolean left, boolean right) {
    Edges edges = new Edges();
    try {
      var values = edges.equiDoubles(a, b, left, right);
      if (edges.draws != 0) throw new AssertionError("eager draw");
      long[] bits = values.limit(3).mapToLong(x -> Double.doubleToRawLongBits(x)).toArray();
      return edges.count + "/" + Arrays.hashCode(bits);
    } catch (IllegalArgumentException ex) {
      return "empty";
    }
  }

  static long seed(RandomGenerator g) {
    return g.equiDoubles(-1.101708, 0.9, false, true).limit(13)
        .mapToLong(value -> Double.doubleToLongBits(value)).sum();
  }

  public static void main(String[] args) {
    System.out.println("endpoints=" + grid(-1, 1, false, false) + "/" + grid(-1, 1, true, false)
        + "/" + grid(-1, 1, false, true) + "/" + grid(-1, 1, true, true));
    System.out.println("spacing=" + grid(0.1, 1, true, true) + "/" + grid(0.3, 1.1, false, true)
        + "/" + grid(-Double.MAX_VALUE, Double.MAX_VALUE, true, true));
    System.out.println("tiny=" + grid(0, Double.MIN_VALUE, true, true) + "/" + grid(-0.0, 0, true, true)
        + "/" + grid(Double.MIN_VALUE, Double.MAX_VALUE, false, false) + "/" + grid(1, 1, true, true));
    System.out.println("excluded=" + grid(1, Math.nextUp(1.0), false, false) + "/" + grid(0, 0, true, false)
        + "/" + grid(2, 1, true, true) + "/" + grid(1, Double.NaN, true, true)
        + "/" + grid(Double.NEGATIVE_INFINITY, 0, true, false));
    System.out.println("seed=" + seed(new Random(51L)) + "/" + seed(new SplittableRandom(92L)));
  }
}
