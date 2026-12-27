package classes.modern_test;

public final class FusedArithmetic {
  private static void fused(double x, double y, double z, double expected) {
    long bits = Double.doubleToLongBits(expected);
    if (Double.doubleToLongBits(Math.fma(x,y,z)) != bits ||
        Double.doubleToLongBits(StrictMath.fma(x,y,z)) != bits)
      throw new AssertionError("double " + x + " * " + y + " + " + z + " got " + Math.fma(x,y,z));
  }
  private static void fused(float x, float y, float z, float expected) {
    int bits = Float.floatToIntBits(expected);
    if (Float.floatToIntBits(Math.fma(x,y,z)) != bits ||
        Float.floatToIntBits(StrictMath.fma(x,y,z)) != bits)
      throw new AssertionError("float " + x + " * " + y + " + " + z + " got " + Math.fma(x,y,z));
  }
  public static void main(String[] args) {
    if (Math.multiplyExact(0x100000000L,-1) != -0x100000000L ||
        StrictMath.multiplyExact(Long.MIN_VALUE,1) != Long.MIN_VALUE) throw new AssertionError();
    try { Math.multiplyExact(Long.MIN_VALUE,-1); throw new AssertionError(); } catch (ArithmeticException expected) {}
    try { StrictMath.multiplyExact(Long.MAX_VALUE,2); throw new AssertionError(); } catch (ArithmeticException expected) {}
    System.out.println("PRODUCT|mixed=signed|rejected=2");
    fused(1.0+0x1p-27,1.0-0x1p-27,-1.0,-0x1p-54);
    fused(Double.MAX_VALUE,2.0,-Double.MAX_VALUE,Double.MAX_VALUE);
    fused(Double.MIN_VALUE,0.5,Double.MIN_VALUE,Double.MIN_VALUE*2.0);
    fused(-0.0,1.0,-0.0,-0.0);
    fused(0.0,Double.NEGATIVE_INFINITY,0.0,Double.NaN);
    fused(Double.MAX_VALUE,2.0,Double.NEGATIVE_INFINITY,Double.NEGATIVE_INFINITY);
    System.out.println("FMA|double=6|rounding=single|limits=true");
    fused(1.0f+0x1p-14f,1.0f-0x1p-14f,-1.0f,-0x1p-28f);
    fused(Float.MAX_VALUE,2.0f,-Float.MAX_VALUE,Float.MAX_VALUE);
    fused(Float.MIN_VALUE,0.5f,Float.MIN_VALUE,Float.MIN_VALUE*2.0f);
    fused(-0.0f,1.0f,-0.0f,-0.0f);
    fused(0.0f,Float.NEGATIVE_INFINITY,0.0f,Float.NaN);
    fused(Float.MAX_VALUE,2.0f,Float.NEGATIVE_INFINITY,Float.NEGATIVE_INFINITY);
    System.out.println("FMA|float=6|rounding=single|limits=true");
  }
}
