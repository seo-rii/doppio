package classes.modern_test;

import java.util.zip.*;
import java.nio.ByteBuffer;

public class UtilClosing {
  public static void main(String[] args) throws Exception {
    Deflater deflater = new Deflater();
    Inflater inflater = new Inflater();
    try (deflater; inflater) {
      deflater.finish();
      int n = deflater.deflate(ByteBuffer.allocate(128));
      if (n == 0) throw new AssertionError();
    }
    deflater.close();
    inflater.close();
    try { deflater.reset(); throw new AssertionError(); }
    catch (RuntimeException ex) { System.out.println("deflater=" + ex.getClass().getSimpleName()); }
    try { inflater.reset(); throw new AssertionError(); }
    catch (RuntimeException ex) { System.out.println("inflater=" + ex.getClass().getSimpleName()); }
  }
}
