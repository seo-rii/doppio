package mix.impl;

import mix.spi.Calls;

public final class Providers {
  public static class Result implements Calls.Product {
    private final int serial = ++Calls.created;
    public int serial() { return serial; }
  }

  // Deliberately not a subtype of Product. Its return type is the provider type.
  public static class Factory {
    static { ++Calls.initialized; }
    private Factory() {}
    public static Result provider() { return new Result(); }
  }

  public static class Broken implements Calls.Broken {
    public Broken() { throw new IllegalArgumentException("ctor"); }
  }

  public static class Throws {
    public static Calls.Throws provider() { throw new IllegalStateException("factory"); }
  }

  public static class Nulls {
    public static Calls.Nulls provider() { return null; }
  }
}
