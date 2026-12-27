package java.util.zip;

import java.nio.ByteBuffer;

/** Reflected Castagnoli CRC. All update forms share the same accumulator. */
public final class CRC32C implements Checksum {
    private static final int[] TABLE = table();
    private int state = -1;

    private static int[] table() {
        int[] values = new int[256];
        for (int i = 0; i < values.length; i++) {
            int v = i;
            for (int k = 0; k < 8; k++) v = (v >>> 1) ^ ((v & 1) == 0 ? 0 : 0x82f63b78);
            values[i] = v;
        }
        return values;
    }

    public void reset() { state = -1; }

    public long getValue() { return ~state & 0xffffffffL; }

    public void update(int value) {
        state = TABLE[(state ^ value) & 255] ^ (state >>> 8);
    }

    public void update(byte[] bytes, int offset, int length) {
        int size = bytes.length;
        if ((offset | length) < 0 || offset > size - length) throw new ArrayIndexOutOfBoundsException();
        for (int i = offset, end = offset + length; i < end; i++) update(bytes[i]);
    }

    public void update(ByteBuffer input) {
        Checksum.super.update(input);
    }
}
