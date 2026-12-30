package probes;
import java.lang.foreign.*;
import java.nio.*;

public final class NativeSharedSegments {
  public static void main(String[] args) {
    System.loadLibrary("shared");
    for (boolean confined : new boolean[]{true,false}) {
      try (Arena arena=confined ? Arena.ofConfined() : Arena.ofShared()) {
        MemorySegment memory=arena.allocate(48,8);
        memory.set(ValueLayout.JAVA_BYTE,12,(byte)33);
        ByteBuffer buffer=memory.asSlice(4,32).asByteBuffer();
        buffer.position(8).limit(24);
        ByteBuffer part=buffer.slice().order(ByteOrder.nativeOrder());
        NativeSharing.inspect(part,part.asIntBuffer().asReadOnlyBuffer(),ByteBuffer.allocate(16));
        if (memory.get(ValueLayout.JAVA_BYTE,13)!=59 || memory.get(ValueLayout.JAVA_BYTE,15)!=76 ||
            memory.get(ValueLayout.JAVA_BYTE,27)!=-2) throw new AssertionError();
        System.out.println((confined?"confined":"shared")+"|segment|slice|int-view|alias");
      }
    }
  }
}
