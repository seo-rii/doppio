package java.util;

import java.lang.reflect.Array;

/** Shared range checks and comparisons for the java.util.Arrays overloads. */
final class DoppioArrayOps {
    private DoppioArrayOps() {}

    private static void range(int length, int from, int to) {
        if (from > to) throw new IllegalArgumentException("fromIndex(" + from + ") > toIndex(" + to + ")");
        if (from < 0) throw new ArrayIndexOutOfBoundsException(from);
        if (to > length) throw new ArrayIndexOutOfBoundsException(to);
    }

    static int compare(Object a, Object b) {
        if (a == b) return 0;
        if (a == null || b == null) return a == null ? -1 : 1;
        return compare(a, 0, Array.getLength(a), b, 0, Array.getLength(b));
    }

    static int compareUnsigned(Object a, Object b) {
        if (a == b) return 0;
        if (a == null || b == null) return a == null ? -1 : 1;
        return compareUnsigned(a, 0, Array.getLength(a), b, 0, Array.getLength(b));
    }

    static int compare(Object a, int from, int end, Object b, int start, int to) {
        return scan(a, from, end, b, start, to, false, false, null);
    }

    static int compareUnsigned(Object a, int from, int end, Object b, int start, int to) {
        return scan(a, from, end, b, start, to, false, true, null);
    }

    static int mismatch(Object a, Object b) {
        return mismatch(a, 0, Array.getLength(a), b, 0, Array.getLength(b));
    }

    static int mismatch(Object a, int from, int end, Object b, int start, int to) {
        return scan(a, from, end, b, start, to, true, false, null);
    }

    static boolean equals(Object a, int from, int end, Object b, int start, int to) {
        return end - from == to - start
            ? mismatch(a, from, end, b, start, to) == -1
            : unequalLengths(a, from, end, b, start, to);
    }

    // equals must validate both ranges even when the lengths already differ.
    private static boolean unequalLengths(Object a, int from, int end, Object b, int start, int to) {
        range(Array.getLength(a), from, end);
        range(Array.getLength(b), start, to);
        return false;
    }

    static int compare(Object a, Object b, Comparator<?> cmp) {
        Objects.requireNonNull(cmp);
        if (a == b) return 0;
        if (a == null || b == null) return a == null ? -1 : 1;
        return compare(a, 0, Array.getLength(a), b, 0, Array.getLength(b), cmp);
    }

    static int compare(Object a, int from, int end, Object b, int start, int to, Comparator<?> cmp) {
        return scan(a, from, end, b, start, to, false, false, Objects.requireNonNull(cmp));
    }

    static int mismatch(Object a, Object b, Comparator<?> cmp) {
        Objects.requireNonNull(cmp);
        return mismatch(a, 0, Array.getLength(a), b, 0, Array.getLength(b), cmp);
    }

    static int mismatch(Object a, int from, int end, Object b, int start, int to, Comparator<?> cmp) {
        return scan(a, from, end, b, start, to, true, false, Objects.requireNonNull(cmp));
    }

    static boolean equals(Object a, Object b, Comparator<?> cmp) {
        Objects.requireNonNull(cmp);
        return a == b || (a != null && b != null &&
            equals(a, 0, Array.getLength(a), b, 0, Array.getLength(b), cmp));
    }

    static boolean equals(Object a, int from, int end, Object b, int start, int to, Comparator<?> cmp) {
        Objects.requireNonNull(cmp);
        return end - from == to - start
            ? mismatch(a, from, end, b, start, to, cmp) == -1
            : unequalLengths(a, from, end, b, start, to);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static int scan(Object a, int from, int end, Object b, int start, int to,
                            boolean mismatch, boolean unsigned, Comparator cmp) {
        range(Array.getLength(a), from, end);
        range(Array.getLength(b), start, to);
        int n = end - from, m = to - start;
        for (int k = 0; k < Math.min(n, m); k++) {
            int i = from + k, j = start + k;
            int c;
            if (a instanceof int[]) {
                int x = ((int[])a)[i], y = ((int[])b)[j];
                c = unsigned ? Integer.compareUnsigned(x, y) : Integer.compare(x, y);
            } else if (a instanceof long[]) {
                long x = ((long[])a)[i], y = ((long[])b)[j];
                c = unsigned ? Long.compareUnsigned(x, y) : Long.compare(x, y);
            } else if (a instanceof byte[]) {
                byte x = ((byte[])a)[i], y = ((byte[])b)[j];
                c = unsigned ? (x & 255) - (y & 255) : x - y;
            } else if (a instanceof short[]) {
                short x = ((short[])a)[i], y = ((short[])b)[j];
                c = unsigned ? (x & 65535) - (y & 65535) : x - y;
            } else if (a instanceof char[]) {
                c = ((char[])a)[i] - ((char[])b)[j];
            } else if (a instanceof boolean[]) {
                c = Boolean.compare(((boolean[])a)[i], ((boolean[])b)[j]);
            } else if (a instanceof double[]) {
                c = Double.compare(((double[])a)[i], ((double[])b)[j]);
            } else if (a instanceof float[]) {
                c = Float.compare(((float[])a)[i], ((float[])b)[j]);
            } else {
                Object x = ((Object[])a)[i], y = ((Object[])b)[j];
                if (cmp != null) c = cmp.compare(x, y);
                else if (mismatch) c = Objects.equals(x, y) ? 0 : 1;
                else c = x == y ? 0 : x == null ? -1 : y == null ? 1 : ((Comparable)x).compareTo(y);
            }
            if (c != 0) return mismatch ? k : c;
        }
        return mismatch ? (n == m ? -1 : Math.min(n, m)) : n - m;
    }
}
