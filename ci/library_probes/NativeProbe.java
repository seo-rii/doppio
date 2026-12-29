package probes;

import java.util.Arrays;

public final class NativeProbe {
  private int offset = 9;
  static long counter = 7;
  static int twice(int number) { return 2 * number; }
  int add(int value) { return value + offset; }
  static int fail() { throw new IllegalStateException("callback"); }

  private static native Class<?> define(ClassLoader loader,byte[] data,boolean named);
  private static native int version();
  private static native long fold(long x, int delta);
  private static native double scale(float factor, double input);
  private static native int pick(int i);
  private static native long pick(long i);
  private static native String echo_문자(String s);
  private static native char[] chars(String s);
  private static native int[] bump(int[] data);
  private static native Object[] references(Object value);
  private static native void raise();
  private native int callback(int value);
  private static native boolean recover();
  private static native int registered(int n);
  private static native void missing();
  private static native int metadata(Object value,Thread thread);
  private static native long wide(long x,double y);
  private static native int roundtrip(int n);
  static long wideAdd(long x,double y) { return x+(long)y; }
  static int nested(int n) { return pick(n); }

  public static void main(String[] args) throws Exception {
    try { missing(); throw new AssertionError(); }
    catch (UnsatisfiedLinkError ok) { System.out.println("unlinked"); }
    System.loadLibrary("doppio_test");
    Runtime.getRuntime().load(args[0]);
    System.out.println("version=" + version());
    System.out.println(fold(0x103050709abcdef0L, -73) + "|" + scale(1.25f,-1234.625));
    System.out.println(pick(-8) + "|" + pick(10000000001L) + "|" + registered(8));
    String s = "A\u0000한\uD83D\uDE04";
    System.out.println("modified=" + s.equals(echo_문자(s)) + "|" + Arrays.equals(s.toCharArray(),chars(s)));
    int[] data = {1,-6,Integer.MIN_VALUE};
    System.out.println(Arrays.toString(bump(data)) + "|" + Arrays.toString(data));
    Object ref = new Object();
    Object[] objects = references(ref);
    System.out.println(objects.length + "|" + (ref == objects[0]) + "|" + (objects[1] == null));
    NativeProbe receiver = new NativeProbe();
    System.out.println(receiver.callback(12) + "|" + receiver.offset + "|" + counter);
    System.out.println("recovered=" + recover());
    System.out.println("metadata=" + metadata(ref,Thread.currentThread()));
    System.out.println("callback=" + wide(9007199254740993L,4.875) + "|" + roundtrip(8));
    try (var bytes = NativeProbe.class.getResourceAsStream("NativeDefined.class")) {
      byte[] classBytes = bytes.readAllBytes();
      ClassLoader loader = new ClassLoader() {};
      Class<?> defined = define(loader,classBytes,true);
      if (defined.getClassLoader()!=loader || !defined.getName().equals("probes.NativeDefined"))
        throw new AssertionError();
      if (!define(new ClassLoader() {},classBytes,false).getName().equals(defined.getName())) throw new AssertionError();
      try { define(loader,classBytes,true); throw new AssertionError(); }
      catch (LinkageError ok) { System.out.println("define=named|inferred|duplicate"); }
    }
    try { raise(); throw new AssertionError(); }
    catch (IllegalArgumentException ex) { System.out.println(ex.getMessage()); }
    try { missing(); throw new AssertionError(); }
    catch (UnsatisfiedLinkError ok) { System.out.println("missing"); }
  }
}

final class NativeDefined {}
