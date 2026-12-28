package java.lang.foreign;

import java.io.IOException;
import java.nio.MappedByteBuffer;
import java.nio.channels.FileChannel;
import java.util.Objects;

/** Share the VM's existing file mapping and lifetime through the owning arena. */
public final class DoppioMapped {
  private DoppioMapped() {}

  public static MemorySegment map(FileChannel channel, FileChannel.MapMode mode, long position,
                                  long size, Arena owner) throws IOException {
    Objects.requireNonNull(mode);
    DoppioArena arena = (DoppioArena) Objects.requireNonNull(owner).scope();
    synchronized (arena) {
      arena.check();
      MappedByteBuffer buffer = channel.map(mode, position, size);
      DoppioRegion region = new DoppioRegion(buffer);
      arena.register(region);
      return new DoppioSegment(arena, region, 0, buffer.capacity(), buffer.isReadOnly());
    }
  }
}
