package java.io;

import java.util.Hashtable;
import java.util.Map;
import java.util.Properties;

/**
 * Filter the storage reconstructed by the SDK's collection readers. No
 * TC_ARRAY appears in the stream for these arrays. The helpers operate on
 * the stored sizes, never an overridable size() on a partial object.
 */
public final class DoppioCollectionInput {
  private DoppioCollectionInput() {}

  private static native DoppioStreamInput state(ObjectInputStream stream);
  private static native int depth(ObjectInputStream stream);

  private static void check(ObjectInputStream stream, Class<?> type, int size)
      throws InvalidClassException {
    if (size < 0) throw new NegativeArraySizeException();
    state(stream).check(type, size, depth(stream));
  }

  public static void list(ObjectInputStream stream, int size) throws IOException {
    stream.readInt(); // legacy capacity, not the restored list size
    if (size < 0) throw new InvalidObjectException("Invalid size: " + size);
    if (size > 0) check(stream, Object[].class, size);
  }

  public static void queue(ObjectInputStream stream, int size) throws IOException {
    stream.readInt();
    check(stream, Object[].class, size);
  }

  public static int deque(ObjectInputStream stream) throws IOException {
    int size = stream.readInt();
    check(stream, Object[].class, size + 1);
    return size;
  }

  public static int copyOnWrite(ObjectInputStream stream) throws IOException {
    int size = stream.readInt();
    check(stream, Object[].class, size);
    return size;
  }

  public static int identity(ObjectInputStream stream, int capacity) throws InvalidClassException {
    check(stream, Object[].class, capacity * 2);
    return capacity;
  }

  private static int bucketCount(int size) {
    if (size <= 1) return 1;
    if (size >= (1 << 30)) return 1 << 30;
    return Integer.highestOneBit(size - 1) << 1;
  }

  public static float map(ObjectInputStream stream, int count, float factor) throws InvalidClassException {
    // The reader already validated the count and bounded the load factor.
    // Modern JDKs round up the quotient before sizing the bucket table.
    int capacity = Math.max(16, bucketCount((int)Math.ceil(count / (double)factor)));
    check(stream, Map.Entry[].class, capacity);
    return capacity;
  }

  public static float bound(float factor) { return Math.min(4f, Math.max(0.25f, factor)); }

  public static int set(ObjectInputStream stream, int size, float factor) throws InvalidClassException {
    int capacity = (int)Math.min(size * Math.min(1f / factor, 4f), 1 << 30);
    check(stream, Map.Entry[].class, bucketCount(capacity));
    return capacity;
  }

  public static int table(Hashtable<?, ?> table, ObjectInputStream stream, int original,
                          int size, float factor) throws IOException {
    if (size < 0) throw new StreamCorruptedException("Illegal # of Elements: " + size);
    int capacity;
    if (table instanceof Properties) {
      capacity = bucketCount((int)(size / 0.75));
    } else {
      if (!(factor > 0)) throw new StreamCorruptedException("Illegal Load: " + factor);
      factor = bound(factor);
      int limit = Math.max(original, (int)(size / factor) + 1);
      capacity = (int)(size * 1.05f / factor) + 3;
      if (capacity > size && (capacity & 1) == 0) capacity--;
      capacity = Math.min(capacity, limit);
      if (capacity < 0) capacity = limit;
    }
    check(stream, Map.Entry[].class, capacity);
    return capacity;
  }
}
