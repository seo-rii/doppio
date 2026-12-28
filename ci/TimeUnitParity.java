package java.util.concurrent;

import java.util.Random;
import java.lang.reflect.Method;
import java.io.BufferedOutputStream;
import java.io.DataOutputStream;

/** Emit the same deterministic sequence of values for the SDK and the Doppio image. */
public final class TimeUnitParity {
  public static void main(String[] args) throws Exception {
    Method residual = TimeUnit.class.getDeclaredMethod("excessNanos", long.class, long.class);
    long[] factors = {1, 1000, 1000000, 1000000000, 60000000000L, 3600000000000L, 86400000000000L};
    Random series = new Random(1);
    try(DataOutputStream results = new DataOutputStream(new BufferedOutputStream(System.out))) {
      for (TimeUnit from : TimeUnit.values()) {
        for (TimeUnit to : TimeUnit.values()) {
          long a = factors[from.ordinal()], b = factors[to.ordinal()];
          long edge = Long.MAX_VALUE / (Math.max(a, b) / Math.min(a, b));
          for (int i = -64; i <= 64; i++) {
            results.writeLong(to.convert(i + edge, from));
            results.writeLong(to.convert(i - edge, from));
          }
          for (int i = 0; i < 4096; i++) results.writeLong(to.convert(series.nextLong(), from));
        }
        for (int i = 0; i < 2048; i++) {
          long t = i == 0 ? Long.MAX_VALUE : series.nextLong() & Long.MAX_VALUE;
          long ms = from.toMillis(t);
          results.writeLong(ms);
          results.writeInt((int)residual.invoke(from, t, ms));
        }
      }
    }
  }
}
