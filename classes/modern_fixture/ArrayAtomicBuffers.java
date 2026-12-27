package classes.modern_test;

import java.nio.*;
import java.util.Arrays;
import java.util.Comparator;
import java.util.concurrent.atomic.*;

public final class ArrayAtomicBuffers {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private static void arrays() {
        check(Arrays.compare((int[]) null, new int[0]) == -1);
        check(Arrays.compare(new int[]{7, 4}, 1, 2, new int[]{4, 1, 2}, 0, 3) == -2);
        check(Arrays.compareUnsigned(new int[]{-1}, new int[]{0}) > 0);
        check(Arrays.compareUnsigned(new byte[]{-1}, 0, 1, new byte[]{0}, 0, 1) == 255);
        check(Arrays.compareUnsigned(new short[]{-1}, new short[]{0}) == 65535);
        check(Arrays.compareUnsigned(new long[]{Long.MIN_VALUE}, new long[]{Long.MAX_VALUE}) > 0);
        check(Arrays.mismatch(new boolean[]{true, false}, new boolean[]{true}) == 1);
        check(Arrays.equals(new char[]{'a','b'}, 1, 2, new char[]{'b'}, 0, 1));
        check(Arrays.mismatch(new float[]{Float.NaN, -0f}, new float[]{Float.NaN, 0f}) == 1);
        check(Arrays.compare(new double[]{-0.0}, new double[]{0.0}) == -1);
        check(Arrays.mismatch(new double[]{1, 2, 3}, 1, 3, new double[]{2, 4}, 0, 2) == 1);
        String[] a = {"one","TWO",null}, b = {"ONE","two",null};
        Comparator<String> c = Comparator.nullsLast(String.CASE_INSENSITIVE_ORDER);
        check(Arrays.equals(a, b, c) && Arrays.compare(a, 1, 3, b, 1, 3, c) == 0);
        check(Arrays.mismatch(a, b, c) == -1 && Arrays.mismatch(a, b) == 0);
        check(Arrays.compare(a, 2, 3, b, 1, 2) < 0);
        check(Arrays.compare(a, b) == "one".compareTo("ONE"));
        try { Arrays.equals(a, 1, 0, b, 0, 0); throw new AssertionError(); }
        catch (IllegalArgumentException expected) {}
        try { Arrays.compare(a, a, null); throw new AssertionError(); }
        catch (NullPointerException expected) {}
        try { Arrays.mismatch(a, 0, 4, b, 0, 3); throw new AssertionError(); }
        catch (ArrayIndexOutOfBoundsException expected) {}
        System.out.println("ARRAYS|primitives=8|unsigned=4|nulls=true|ranges=true|float=total-order");
    }

    private static void atomics() {
        AtomicInteger i = new AtomicInteger(1);
        i.setRelease(7);
        check(i.compareAndExchange(0, 2) == 7 && i.getAcquire() == 7);
        check(i.compareAndExchangeRelease(7, 11) == 7 && i.getOpaque() == 11);
        AtomicBoolean flag = new AtomicBoolean();
        flag.setOpaque(true);
        check(flag.compareAndExchangeAcquire(true, false) && !flag.getPlain());
        AtomicLong l = new AtomicLong(Long.MIN_VALUE);
        check(l.compareAndExchange(Long.MIN_VALUE, Long.MAX_VALUE) == Long.MIN_VALUE);
        check(l.getAcquire() == Long.MAX_VALUE);
        String a = new String("abc"), b = new String("abc");
        AtomicReference<String> ref = new AtomicReference<>(a);
        check(ref.compareAndExchange(b, null) == a && ref.getOpaque() == a);
        check(ref.compareAndExchangeAcquire(a, null) == a && ref.getPlain() == null);
        AtomicReferenceArray<String> refs = new AtomicReferenceArray<>(2);
        refs.setPlain(1, a);
        check(refs.compareAndExchangeRelease(1, a, b) == a && refs.getAcquire(1) == b);
        AtomicLongArray longs = new AtomicLongArray(2);
        longs.setRelease(1, Long.MIN_VALUE);
        check(longs.compareAndExchange(1, Long.MIN_VALUE, 2) == Long.MIN_VALUE && longs.getPlain(1) == 2);
        AtomicIntegerArray ints = new AtomicIntegerArray(2);
        ints.setOpaque(1, 4);
        check(ints.compareAndExchangeAcquire(1, 5, 6) == 4 && !ints.weakCompareAndSetPlain(1, 5, 6));
        try { ints.getPlain(-1); throw new AssertionError(); }
        catch (IndexOutOfBoundsException expected) {}
        System.out.println("ATOMIC|classes=7|witness=true|identity=true|long=exact|bounds=true");
    }

    private static void buffers() {
        for (ByteBuffer b : new ByteBuffer[]{ByteBuffer.allocate(8), ByteBuffer.allocateDirect(8)}) {
            b.put(0, new byte[]{1,2,3,4,5,6}).position(2).mark().position(3).limit(6);
            check(b.put(1, b, 0, 5) == b);
            byte[] copy = new byte[7];
            check(b.get(0, copy, 1, 6) == b && Arrays.equals(copy, new byte[]{0,1,1,2,3,4,5}));
            check(b.position() == 3 && b.limit() == 6 && b.reset().position() == 2);
            Buffer base = b;
            check(base.slice(1, 4).capacity() == 4 && base.duplicate().position() == 2);
            ByteBuffer v = b.order(ByteOrder.LITTLE_ENDIAN).slice(2, 3);
            check(v.order() == ByteOrder.BIG_ENDIAN && v.get(0) == 2);
            v.put(0, (byte)8);
            check(b.get(2) == 8 && b.mismatch(v) == 3);
            check(b.alignmentOffset(1, 1) == 0);
            if (b.isDirect()) {
                ByteBuffer aligned = b.clear().alignedSlice(4);
                check(aligned.alignmentOffset(0, 4) == 0 && aligned.capacity() % 4 == 0);
            }
            try { v.asReadOnlyBuffer().put(0, new byte[1]); throw new AssertionError(); }
            catch (ReadOnlyBufferException expected) {}
            try { v.get(1, new byte[3]); throw new AssertionError(); }
            catch (IndexOutOfBoundsException expected) {}
        }
        IntBuffer ints = IntBuffer.allocate(4).put(0, new int[]{1,2,3,4});
        check(ints.slice(1,2).mismatch(IntBuffer.wrap(new int[]{2,3})) == -1);
        check(LongBuffer.wrap(new long[]{Long.MAX_VALUE}).mismatch(LongBuffer.wrap(new long[]{1})) == 0);
        check(ShortBuffer.allocate(4).put(1,new short[]{1}).get(1) == 1);
        check(FloatBuffer.wrap(new float[]{Float.NaN,0f}).mismatch(FloatBuffer.wrap(new float[]{Float.NaN,-0f})) == -1);
        check(DoubleBuffer.wrap(new double[]{Double.NaN,0d}).mismatch(DoubleBuffer.wrap(new double[]{Double.NaN,-0d})) == -1);
        CharBuffer text = CharBuffer.wrap("abcde").position(1);
        check(!text.isEmpty() && text.slice(1,2).toString().equals("bc"));
        check(text.position(text.limit()).isEmpty());
        System.out.println("BUFFERS|typed=7|heap=true|direct=true|marks=true|overlap=true|bounds=true");
    }

    private static void alignment() {
        ByteBuffer heap = ByteBuffer.allocate(16).position(1).slice().asReadOnlyBuffer();
        try { heap.alignmentOffset(0, 3); throw new AssertionError(); }
        catch (IllegalArgumentException expected) {}
        try {
            check(heap.alignmentOffset(0, 4) == 1);
            System.out.println("ALIGN|heap=8|invalid=rejected");
        } catch (UnsupportedOperationException newer) {
            System.out.println("ALIGN|heap=1|invalid=rejected");
        }
    }

    public static void main(String[] args) throws Exception {
        check(AtomicReference.class.getDeclaredMethod("compareAndExchange", Object.class, Object.class)
            .getGenericReturnType().getTypeName().equals("V"));
        check(AtomicReferenceArray.class.getDeclaredMethod("getAcquire", int.class)
            .getGenericReturnType().getTypeName().equals("E"));
        check(Arrays.class.getDeclaredMethod("compare", Comparable[].class, Comparable[].class)
            .getTypeParameters().length == 1);
        arrays();
        atomics();
        buffers();
        alignment();
    }
}
