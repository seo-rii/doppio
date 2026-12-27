package legacy.plugin;

import legacy.spi.Greeter;

public final class Greeting implements Greeter {
  public int value() { return 73; }

  // A class-path provider in an automatic module must use its constructor.
  public static Greeter provider() { throw new AssertionError("factory called"); }
}
