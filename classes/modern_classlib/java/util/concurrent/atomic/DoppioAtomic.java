package java.util.concurrent.atomic;

/**
 * Read a witness, then use the stock atomic CAS. A failed CAS means the
 * witness must be read again. Reference comparison must use identity.
 */
final class DoppioAtomic {
    private DoppioAtomic() {}

    static boolean exchange(AtomicBoolean value, boolean expected, boolean next) {
        for (;;) {
            boolean witness = value.get();
            if (witness != expected || value.compareAndSet(expected, next)) return witness;
        }
    }

    static int exchange(AtomicInteger value, int expected, int next) {
        for (;;) {
            int witness = value.get();
            if (witness != expected || value.compareAndSet(expected, next)) return witness;
        }
    }

    static long exchange(AtomicLong value, long expected, long next) {
        for (;;) {
            long witness = value.get();
            if (witness != expected || value.compareAndSet(expected, next)) return witness;
        }
    }

    static <T> T exchange(AtomicReference<T> value, T expected, T next) {
        for (;;) {
            T witness = value.get();
            if (witness != expected || value.compareAndSet(expected, next)) return witness;
        }
    }

    static int exchange(AtomicIntegerArray value, int index, int expected, int next) {
        for (;;) {
            int witness = value.get(index);
            if (witness != expected || value.compareAndSet(index, expected, next)) return witness;
        }
    }

    static long exchange(AtomicLongArray value, int index, long expected, long next) {
        for (;;) {
            long witness = value.get(index);
            if (witness != expected || value.compareAndSet(index, expected, next)) return witness;
        }
    }

    static <T> T exchange(AtomicReferenceArray<T> value, int index, T expected, T next) {
        for (;;) {
            T witness = value.get(index);
            if (witness != expected || value.compareAndSet(index, expected, next)) return witness;
        }
    }
}
