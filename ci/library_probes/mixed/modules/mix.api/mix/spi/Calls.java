package mix.spi;

/** Kept outside provider classes so probing these counters never initializes one. */
public final class Calls {
  public static int initialized, created;
  public interface Product { int serial(); }
  public interface Broken {}
  public interface Throws {}
  public interface Nulls {}
}
