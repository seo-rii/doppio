package classes.modern_test;

public final class ExactPowers {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }
  private static void overflow(Runnable task) {
    try {
      task.run();
      throw new AssertionError("expected overflow");
    } catch (ArithmeticException expected) {}
  }
  public static void main(String[] args) {
    check(Math.powExact(0,0) == 1 && StrictMath.powExact(0L,0) == 1L);
    check(Math.powExact(-1,Integer.MAX_VALUE) == -1 && StrictMath.powExact(-1L, Integer.MAX_VALUE) == -1);
    check(Math.powExact(-2,31) == Integer.MIN_VALUE && StrictMath.powExact(-2L,63) == Long.MIN_VALUE);
    check(StrictMath.powExact(-2,30) == (1 << 30) && Math.powExact(-2L,62) == (1L << 62));
    overflow(() -> Math.powExact(1,-1));
    overflow(() -> StrictMath.powExact(0L,Integer.MIN_VALUE));
    overflow(() -> StrictMath.powExact(2,31));
    overflow(() -> Math.powExact(2L,63));
    System.out.println("POW|signed=exact|zero=1|exponent=max|rejected=4");

    check(Math.unsignedMultiplyExact(65537,65535) == -1);
    check(StrictMath.unsignedMultiplyExact(-1,1) == -1);
    check(Math.unsignedMultiplyExact(-1L,1L) == -1L);
    check(StrictMath.unsignedMultiplyExact(0x100000001L,0xffffffffL) == -1L);
    check(Math.unsignedMultiplyExact(1L,-1) == 0xffffffffL);
    check(StrictMath.unsignedMultiplyExact(-1L,0) == 0);
    overflow(() -> Math.unsignedMultiplyExact(-1,2));
    overflow(() -> StrictMath.unsignedMultiplyExact(65536,65536));
    overflow(() -> StrictMath.unsignedMultiplyExact(Long.MIN_VALUE,2));
    overflow(() -> Math.unsignedMultiplyExact(-1L,-1L));
    System.out.println("PRODUCT|unsigned=exact|mixed=zeroExtended|rejected=4");

    check(Math.unsignedPowExact(2,31) == Integer.MIN_VALUE);
    check(StrictMath.unsignedPowExact(2L,63) == Long.MIN_VALUE);
    check(StrictMath.unsignedPowExact(-1,1) == -1 && Math.unsignedPowExact(-1L,1) == -1L);
    overflow(() -> Math.unsignedPowExact(2,32));
    overflow(() -> StrictMath.unsignedPowExact(2L,64));
    overflow(() -> StrictMath.unsignedPowExact(-1,2));
    overflow(() -> Math.unsignedPowExact(-1L,2));
    overflow(() -> Math.unsignedPowExact(0,-1));
    overflow(() -> StrictMath.unsignedPowExact(1L,-1));
    System.out.println("POW|unsigned=exact|topBit=preserved|rejected=6");
  }
}
