package probes;

public class NativeAccess {
  static native int blocked();

  private static void denied(Runnable action) {
    try { action.run(); throw new AssertionError("unexpected native access"); }
    catch (UnsatisfiedLinkError expected) { System.out.println("denied"); }
  }
  public static void main(String[] args) {
    String path = args[1];
    if (args[0].equals("restricted")) {
      System.load(path);
      denied(NativeAccess::blocked);
      return;
    }
    if (args[0].equals("bad-version")) {
      denied(() -> System.load(path));
      denied(() -> System.loadLibrary("doppio_test"));
      return;
    }
    denied(() -> System.load("relative"));
    denied(() -> System.loadLibrary("path/name"));
    try { System.loadLibrary(null); throw new AssertionError(); }
    catch (NullPointerException expected) { System.out.println("null"); }
    try { Runtime.getRuntime().load(null); throw new AssertionError(); }
    catch (NullPointerException expected) { System.out.println("null"); }
    System.setProperty("java.library.path",path.substring(0,path.lastIndexOf('/')));
    System.setProperty("doppio.jni.library",path);
    denied(() -> System.load(path));
    denied(() -> Runtime.getRuntime().loadLibrary("doppio_test"));
    denied(NativeAccess::blocked);
  }
}
