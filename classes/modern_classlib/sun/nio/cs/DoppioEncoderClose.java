package sun.nio.cs;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.CharsetEncoder;

/** Keep the retained encoder's final drain inside the stream's lifetime. */
final class DoppioEncoderClose {
  private DoppioEncoderClose() {}

  static void close(StreamEncoder encoder, OutputStream stream, CharsetEncoder charset) throws IOException {
    boolean drained = false;
    try (stream) {
      encoder.implClose();
      drained = true;
    } catch (IOException failure) {
      // implClose already resets on a failed drain. Reset once on a failed close too.
      if (drained) charset.reset();
      throw failure;
    }
  }
}
