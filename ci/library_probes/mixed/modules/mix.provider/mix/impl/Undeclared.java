package mix.impl;

import mix.spi.Echo;

public final class Undeclared implements Echo {
  public Undeclared() { throw new AssertionError("named provider from class-path file"); }
  public int value() { return -1; }
}
