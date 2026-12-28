package classes.modern_test;

public class PrimitiveNames {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  public static void main(String[] args) {
    check(Class.forPrimitiveName("int") == int.class);
    check(Class.forPrimitiveName("void") == void.class);
    check(Class.forPrimitiveName("java.lang.String") == null);
    check(Class.forPrimitiveName("I") == null);
    try { Class.forPrimitiveName(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    System.out.println("primitive=name|unknown|null");
  }
}
