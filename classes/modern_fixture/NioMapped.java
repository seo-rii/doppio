package classes.modern_test;

import java.io.*;
import java.lang.foreign.*;
import java.nio.channels.FileChannel;
import java.nio.charset.*;
import java.util.Arrays;

public final class NioMapped {
  static void check(boolean value) { if (!value) throw new AssertionError(); }

  public static void main(String... args) throws Exception {
    for (Charset charset : new Charset[]{StandardCharsets.UTF_32, StandardCharsets.UTF_32BE, StandardCharsets.UTF_32LE}) {
      String text = "A\ud83d\ude80";
      byte[] bytes = text.getBytes(charset);
      check(bytes.length == 8 && new String(bytes, charset).equals(text));
      System.out.println(charset.name() + "|" + Arrays.toString(bytes));
    }
    File file = new File("nio-mapped.dat");
    MemorySegment segment;
    try (RandomAccessFile data = new RandomAccessFile(file, "rw")) {
      data.write(new byte[]{0,1,2,3,4});
      FileChannel channel = data.getChannel();
      try (Arena arena = Arena.ofConfined()) {
        segment = channel.map(FileChannel.MapMode.READ_WRITE, 1, 3, arena);
        check(segment.isMapped() && segment.isNative() && !segment.isReadOnly());
        check(segment.scope() == arena.scope() && segment.byteSize() == 3);
        check(segment.get(ValueLayout.JAVA_BYTE, 0) == 1);
        MemorySegment slice = segment.asSlice(1, 1);
        check(slice.isMapped());
        slice.set(ValueLayout.JAVA_BYTE, 0, (byte) 33);
        slice.force();
        data.seek(2);
        check(data.read() == 33);
        MemorySegment ro = channel.map(FileChannel.MapMode.READ_ONLY, 0, 5, arena);
        check(ro.isReadOnly() && ro.get(ValueLayout.JAVA_BYTE, 2) == 33);
        try { ro.set(ValueLayout.JAVA_BYTE, 2, (byte) 0); throw new AssertionError(); }
        catch (IllegalArgumentException expected) {}
        System.out.println("mapped|offset|slice|force|read-only");
      }
      try { segment.get(ValueLayout.JAVA_BYTE, 0); throw new AssertionError(); }
      catch (IllegalStateException expected) {}
      System.out.println("mapped|arena-closed");
    } finally { check(file.delete()); }
  }
}
