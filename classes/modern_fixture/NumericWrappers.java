package classes.modern_test;

import java.lang.constant.ConstantDescs;

public final class NumericWrappers {
  private static void require(boolean value) { if (!value) throw new AssertionError(); }

  public static void main(String[] args) throws Exception {
    int digest = 0;
    for (int h = 0; h < 65536; h++) {
      float f = Float.float16ToFloat((short)h);
      digest = digest * 31 + Float.floatToIntBits(f);
      if (!Float.isNaN(f)) require(Float.floatToFloat16(f) == (short)h);
    }
    for (float f : new float[] {0x1.0p-25f, 0x1.8p-25f, 0x1.8p-24f, 0x1.002p0f,
        -0x1.006p0f, -65519f, 65520f, Float.MIN_VALUE, Float.MAX_VALUE}) {
      digest = 31 * digest + Float.floatToFloat16(f);
    }
    System.out.println("binary16=" + digest);
    long folded = 0;
    for (long m : new long[]{0L, 1L, 0x1111333355557777L, 0x8000000180000001L, -1L}) {
      for (long x : new long[]{-1, 0, 1, 7, -3, Long.MIN_VALUE, 0x1020304050607080L}) {
        require(Long.expand(Long.compress(x, m), m) == (x & m));
        require(Integer.expand(Integer.compress((int)x, (int)m), (int)m) == (int)(x & m));
        folded = 31 * folded + Long.compress(x, m) + Integer.expand((int)x, (int)m);
      }
    }
    System.out.println("compress=" + folded);
    require(Byte.compareUnsigned((byte)-1, (byte)0) == 255);
    require(Short.compareUnsigned((short)-1, (short)0) == 65535);
    require(Long.parseLong(":-8000000000000000.", 1, 18, 16) == Long.MIN_VALUE);
    require(Integer.parseInt("x-0010y", 1, 6, 8) == -8);
    require(Integer.parseUnsignedInt(new StringBuilder("!ffffffff"), 1, 9, 16) == -1);
    require(Long.parseUnsignedLong("=18446744073709551615.", 1, 21, 10) == -1L);
    try { Integer.parseInt("+", 0, 1, 10); throw new AssertionError(); }
    catch (NumberFormatException expected) {}
    try { Long.parseLong("0", 1, 0, 10); throw new AssertionError(); }
    catch (IndexOutOfBoundsException expected) {}
    System.out.println("ranges=unsigned|subsequence|exceptions");
    require(StrictMath.incrementExact(4) == 5 && StrictMath.decrementExact(3L) == 2L);
    try { StrictMath.negateExact(Long.MIN_VALUE); throw new AssertionError(); }
    catch (ArithmeticException expected) {}
    require(Float.class.getField("PRECISION").getInt(null) == 24);
    require(Double.class.getField("PRECISION").getInt(null) == 53);
    require(StrictMath.class.getField("TAU").getDouble(null) == 2 * Math.PI);
    require(Math.class.getField("TAU").getDouble(null) == 2 * Math.PI);
    require(Character.class.getField("DIRECTIONALITY_POP_DIRECTIONAL_ISOLATE").getByte(null) == 22);
    System.out.println("constants=precision|tau|directionality|exact");
    require(ConstantDescs.MTD_void.descriptorString().equals("()V"));
    require(ConstantDescs.BSM_CLASS_DATA.methodName().equals("classData"));
    require(ConstantDescs.BSM_CLASS_DATA_AT.methodName().equals("classDataAt"));
    require(ConstantDescs.class.getField("INIT_NAME").get(null).equals("<init>"));
    System.out.println("nominal=void|classData|classDataAt|init");
  }
}
