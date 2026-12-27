package java.util.zip;

import java.nio.ByteBuffer;

public interface Checksum {
    void update(int b);
    void update(byte[] bytes, int offset, int length);
    long getValue();
    void reset();

    default void update(byte[] bytes) {
        update(bytes, 0, bytes.length);
    }

    default void update(ByteBuffer input) {
        int length = input.remaining();
        if (length == 0) return;
        if (input.hasArray()) {
            update(input.array(), input.arrayOffset() + input.position(), length);
            input.position(input.limit());
        } else {
            byte[] chunk = new byte[Math.min(length, 4096)];
            while (input.hasRemaining()) {
                int n = Math.min(input.remaining(), chunk.length);
                input.get(chunk, 0, n);
                update(chunk, 0, n);
            }
        }
    }
}
