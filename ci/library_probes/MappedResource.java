package classes.modern_test;

import java.lang.ref.Cleaner;
import java.lang.reflect.Method;
import java.nio.MappedByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;

import static java.nio.file.StandardOpenOption.READ;
import static java.nio.file.StandardOpenOption.WRITE;

public final class MappedResource {
  public static void main(String[] args) throws Exception {
    Path dir = Files.createTempDirectory("mapped-cleanup-");
    Path data = dir.resolve("payload");
    try {
      Files.write(data, new byte[]{1, 2, 3, 4});
      Cleaner worker = Cleaner.create();
      try (FileChannel channel = FileChannel.open(data, READ, WRITE)) {
        MappedByteBuffer buffer = channel.map(FileChannel.MapMode.READ_WRITE, 1, 3);
        Cleaner.Cleanable close = worker.register(buffer, () -> {
          try {
            channel.close();
          } catch (Exception e) {
            throw new AssertionError(e);
          }
        });
        close.clean();
        close.clean();
        if (channel.isOpen()) throw new AssertionError("channel survived cleanup");
        buffer.put(0, (byte) 42);
        buffer.force();
        if (Files.readAllBytes(data)[1] != 42) throw new AssertionError("lost force after close");

        // Exercise the actual direct buffer's cleaner and its unmapper. The
        // retained guest and current JDKs use different internal return types.
        Method getter = buffer.getClass().getMethod("cleaner");
        getter.setAccessible(true);
        Object ticket = getter.invoke(buffer);
        Method clean = ticket.getClass().getMethod("clean");
        clean.setAccessible(true);
        clean.invoke(ticket);
        clean.invoke(ticket);
      }
      System.out.println("MAPPED|closed=true|forced=42|cleaned=twice");
    } finally {
      Files.deleteIfExists(data);
      Files.deleteIfExists(dir);
    }
  }
}
