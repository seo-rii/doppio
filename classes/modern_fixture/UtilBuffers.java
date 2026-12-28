package classes.modern_test;

import java.util.Arrays;
import java.util.zip.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.time.*;

public class UtilBuffers {
  static ByteBuffer view(byte[] data, boolean direct) {
    ByteBuffer b = direct ? ByteBuffer.allocateDirect(data.length + 4) : ByteBuffer.allocate(data.length + 4);
    b.position(2).put(data).flip().position(2);
    return b.asReadOnlyBuffer();
  }

  static void transfer(boolean direct, boolean dictionary) throws Exception {
    byte[] content = "compare buffered streams and their positions / ".repeat(32).getBytes(StandardCharsets.UTF_8);
    byte[] dict = "streams and their positions".getBytes(StandardCharsets.UTF_8);
    var deflater = new Deflater();
    var inflater = new Inflater();
    try {
      if (dictionary) {
        ByteBuffer prefix = view(dict, direct);
        deflater.setDictionary(prefix);
        if (prefix.hasRemaining()) throw new AssertionError();
      }
      ByteBuffer source = view(content, direct);
      deflater.setInput(source);
      if (source.position() != 2 || deflater.needsInput()) throw new AssertionError();
      deflater.finish();
      ByteBuffer compressed = direct ? ByteBuffer.allocateDirect(2048) : ByteBuffer.allocate(2048);
      compressed.position(3);
      int size = deflater.deflate(compressed, Deflater.NO_FLUSH);
      if (source.hasRemaining() || !deflater.finished() || size != compressed.position() - 3)
        throw new AssertionError("deflate position");
      compressed.flip().position(3);
      inflater.setInput(compressed);
      ByteBuffer dst = direct ? ByteBuffer.allocateDirect(content.length + 3) : ByteBuffer.allocate(content.length + 3);
      dst.position(2);
      int count = inflater.inflate(dst);
      if (dictionary) {
        if (!inflater.needsDictionary() || count != 0) throw new AssertionError("missing dictionary request");
        ByteBuffer prefix = view(dict, direct);
        inflater.setDictionary(prefix);
        if (prefix.hasRemaining()) throw new AssertionError();
        count = inflater.inflate(dst);
      }
      if (count != content.length || dst.position() != count + 2 || compressed.hasRemaining() || !inflater.finished())
        throw new AssertionError("inflate position");
      byte[] result = new byte[count];
      dst.flip().position(2).get(result);
      System.out.println("transfer=" + direct + "/" + dictionary + "/" + Arrays.equals(content, result)
          + "/" + deflater.getBytesRead() + "/" + inflater.getBytesWritten());
    } finally {
      inflater.end();
      deflater.end();
    }
  }

  interface Work { void run() throws Exception; }
  static String failure(Work work) {
    try { work.run(); return "accepted"; }
    catch (Exception e) { return e.getClass().getSimpleName(); }
  }

  public static void main(String[] args) throws Exception {
    for (boolean direct : new boolean[]{false, true}) {
      transfer(direct, false);
      transfer(direct, true);
    }
    var d = new Deflater();
    var i = new Inflater();
    var target = ByteBuffer.allocate(128);
    try {
      var input = view(new byte[]{1, 2, 3, 4, 5}, false);
      d.setInput(input);
      d.finish();
      byte[] array = new byte[256];
      int count = d.deflate(array);
      i.setInput(array, 0, count);
      System.out.println("mixed=" + input.remaining() + "/" + i.inflate(target) + "/" + target.position());
      d.reset(); i.reset();
      d.setInput(new byte[]{1, 2});
      d.finish();
      System.out.println("reset=" + (d.deflate(target) > 0) + "/" + d.finished());
      System.out.println("invalid=" + failure(() -> d.deflate(target.asReadOnlyBuffer())) + "/"
          + failure(() -> i.inflate(target.asReadOnlyBuffer())) + "/"
          + failure(() -> d.deflate(target, 8)) + "/" + failure(() -> i.setInput((ByteBuffer) null)));
      var bad = view(new byte[]{-1, -1, -1, -1}, true);
      i.setInput(bad);
      System.out.println("malformed=" + failure(() -> i.inflate(target)) + "/" + bad.position() + "/" + i.getBytesRead());
    } finally {
      d.end(); i.end();
    }
    var entry = new ZipEntry("file.txt");
    System.out.println("initial=" + failure(entry::getTimeLocal));
    for (int year : new int[]{1978, 2026, 2110}) {
      var date = LocalDateTime.of(year, 9, 7, 11, 24, 37, 123456789);
      entry.setTimeLocal(date);
      System.out.println("date=" + entry.getTimeLocal());
    }
  }
}
