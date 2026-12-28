package java.nio;

import java.lang.reflect.Array;
import java.util.Objects;

/** Absolute operations use independent views to preserve position, limit and mark. */
final class DoppioBuffers {
    private DoppioBuffers() {}

    private static void check(int start, int length, int limit) {
        if ((start | length) < 0 || start > limit - length) throw new IndexOutOfBoundsException();
    }

    private static Buffer view(Buffer b, int start, int length) {
        check(start, length, b.limit());
        return duplicate(b).limit(start + length).position(start);
    }

    // The retained SDK declares these operations on each typed buffer.
    private static Buffer duplicate(Buffer b) {
        if (b instanceof ByteBuffer) return ((ByteBuffer)b).duplicate();
        if (b instanceof CharBuffer) return ((CharBuffer)b).duplicate();
        if (b instanceof ShortBuffer) return ((ShortBuffer)b).duplicate();
        if (b instanceof IntBuffer) return ((IntBuffer)b).duplicate();
        if (b instanceof LongBuffer) return ((LongBuffer)b).duplicate();
        if (b instanceof FloatBuffer) return ((FloatBuffer)b).duplicate();
        if (b instanceof DoubleBuffer) return ((DoubleBuffer)b).duplicate();
        throw new IllegalArgumentException("Unknown buffer type");
    }

    static Buffer slice(Buffer b, int start, int length) {
        b = view(b, start, length);
        if (b instanceof ByteBuffer) return ((ByteBuffer)b).slice();
        if (b instanceof CharBuffer) return ((CharBuffer)b).slice();
        if (b instanceof ShortBuffer) return ((ShortBuffer)b).slice();
        if (b instanceof IntBuffer) return ((IntBuffer)b).slice();
        if (b instanceof LongBuffer) return ((LongBuffer)b).slice();
        if (b instanceof FloatBuffer) return ((FloatBuffer)b).slice();
        if (b instanceof DoubleBuffer) return ((DoubleBuffer)b).slice();
        throw new IllegalArgumentException("Unknown buffer type");
    }

    static Buffer get(Buffer b, int start, Object a) {
        return get(b, start, a, 0, Array.getLength(a));
    }

    static Buffer get(Buffer original, int start, Object a, int off, int length) {
        Buffer b = view(original, start, length);
        check(off, length, Array.getLength(a));
        if (b instanceof ByteBuffer) ((ByteBuffer)b).get((byte[])a, off, length);
        else if (b instanceof CharBuffer) ((CharBuffer)b).get((char[])a, off, length);
        else if (b instanceof ShortBuffer) ((ShortBuffer)b).get((short[])a, off, length);
        else if (b instanceof IntBuffer) ((IntBuffer)b).get((int[])a, off, length);
        else if (b instanceof LongBuffer) ((LongBuffer)b).get((long[])a, off, length);
        else if (b instanceof FloatBuffer) ((FloatBuffer)b).get((float[])a, off, length);
        else if (b instanceof DoubleBuffer) ((DoubleBuffer)b).get((double[])a, off, length);
        else throw new AssertionError();
        return original;
    }

    static Buffer put(Buffer b, int start, Object a) {
        return put(b, start, a, 0, Array.getLength(a));
    }

    static Buffer put(Buffer original, int start, Object a, int off, int length) {
        if (original.isReadOnly()) throw new ReadOnlyBufferException();
        Buffer b = view(original, start, length);
        check(off, length, Array.getLength(a));
        if (b instanceof ByteBuffer) ((ByteBuffer)b).put((byte[])a, off, length);
        else if (b instanceof CharBuffer) ((CharBuffer)b).put((char[])a, off, length);
        else if (b instanceof ShortBuffer) ((ShortBuffer)b).put((short[])a, off, length);
        else if (b instanceof IntBuffer) ((IntBuffer)b).put((int[])a, off, length);
        else if (b instanceof LongBuffer) ((LongBuffer)b).put((long[])a, off, length);
        else if (b instanceof FloatBuffer) ((FloatBuffer)b).put((float[])a, off, length);
        else if (b instanceof DoubleBuffer) ((DoubleBuffer)b).put((double[])a, off, length);
        else throw new AssertionError();
        return original;
    }

    static Buffer put(Buffer b, int index, Buffer src, int offset, int length) {
        if (b.isReadOnly()) throw new ReadOnlyBufferException();
        check(index, length, b.limit());
        check(offset, length, src.limit());
        // Aliasing is legal, even with differently ordered views of the same
        // memory. Snapshot the source elements before writing the first one.
        Class<?> element = b instanceof ByteBuffer ? byte.class : b instanceof CharBuffer ? char.class :
            b instanceof ShortBuffer ? short.class : b instanceof IntBuffer ? int.class :
            b instanceof LongBuffer ? long.class : b instanceof FloatBuffer ? float.class : double.class;
        Object copy = Array.newInstance(element, length);
        get(src, offset, copy, 0, length);
        return put(b, index, copy, 0, length);
    }

    static int mismatch(Buffer a, Buffer b) {
        int n = Math.min(a.remaining(), b.remaining());
        for (int k = 0, i = a.position(), j = b.position(); k < n; k++, i++, j++) {
            if (!equal(a, i, b, j)) return k;
        }
        return a.remaining() == b.remaining() ? -1 : n;
    }

    private static boolean equal(Buffer a, int i, Buffer b, int j) {
        if (a instanceof ByteBuffer) return ((ByteBuffer)a).get(i) == ((ByteBuffer)b).get(j);
        if (a instanceof CharBuffer) return ((CharBuffer)a).get(i) == ((CharBuffer)b).get(j);
        if (a instanceof ShortBuffer) return ((ShortBuffer)a).get(i) == ((ShortBuffer)b).get(j);
        if (a instanceof IntBuffer) return ((IntBuffer)a).get(i) == ((IntBuffer)b).get(j);
        if (a instanceof LongBuffer) return ((LongBuffer)a).get(i) == ((LongBuffer)b).get(j);
        double x = a instanceof FloatBuffer ? ((FloatBuffer)a).get(i) : ((DoubleBuffer)a).get(i);
        double y = b instanceof FloatBuffer ? ((FloatBuffer)b).get(j) : ((DoubleBuffer)b).get(j);
        return x == y || (Double.isNaN(x) && Double.isNaN(y));
    }

    static void getChars(CharBuffer b, int start, int end, char[] dst, int offset) {
        Objects.checkFromToIndex(start, end, b.remaining());
        get(b, b.position() + start, dst, offset, end - start);
    }

    static boolean isEmpty(CharBuffer b) {
        return !b.hasRemaining();
    }

    static int alignmentOffset(ByteBuffer b, int index, int unit) {
        if (index < 0 || unit < 1 || (unit & (unit - 1)) != 0) throw new IllegalArgumentException();
        return alignmentOffset0(b, index, unit);
    }

    private static native int alignmentOffset0(ByteBuffer b, int index, int unit);

    static ByteBuffer alignedSlice(ByteBuffer b, int unit) {
        int p = b.position(), l = b.limit();
        int start = p + ((-alignmentOffset(b, p, unit)) & (unit - 1));
        int end = l - alignmentOffset(b, l, unit);
        if (start < p || start > l || end < p) return (ByteBuffer)slice(b, p, 0);
        return (ByteBuffer)slice(b, start, end - start);
    }
}
