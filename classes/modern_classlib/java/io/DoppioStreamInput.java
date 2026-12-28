package java.io;

import java.lang.reflect.Array;
import java.lang.reflect.Proxy;

/** Per-stream state. Count bytes below the block and peek buffers, including
 * the serialization header. Keep immutable snapshots for callbacks that retain
 * their FilterInfo, without holding onto any objects from the graph. */
final class DoppioStreamInput extends FilterInputStream {
  private ObjectInputFilter filter;
  private boolean assigned;
  private long references;
  private long bytes;
  private int parentDepth;
  private static final boolean LATE = Boolean.getBoolean("jdk.serialSetFilterAfterRead");

  DoppioStreamInput(InputStream source) {
    super(source);
    filter = ObjectInputFilter.Config.streamFactory().apply(null, ObjectInputFilter.Config.getSerialFilter());
  }

  ObjectInputFilter get() { return filter; }

  void set(ObjectInputFilter value) {
    if (references != 0 && !LATE)
      throw new IllegalStateException("filter can not be set after an object has been read");
    if (assigned) throw new IllegalStateException("filter can not be set more than once");
    assigned = true;
    ObjectInputFilter next = ObjectInputFilter.Config.getSerialFilterFactory().apply(filter, value);
    if (filter != null && next == null)
      throw new IllegalStateException("filter can not be replaced with null filter");
    filter = next;
  }

  public int read() throws IOException {
    int value = in.read();
    if (value != -1) bytes++;
    return value;
  }

  public int read(byte[] buffer, int offset, int length) throws IOException {
    int count = in.read(buffer, offset, length);
    if (count > 0) bytes += count;
    return count;
  }

  public long skip(long length) throws IOException {
    long skipped = in.skip(length);
    bytes += skipped;
    return skipped;
  }

  void enter() { references++; }
  void enterParent() { references++; parentDepth++; }
  void exitParent() { parentDepth--; }

  private static final class Snapshot implements ObjectInputFilter.FilterInfo {
    private final Class<?> type;
    private final long length, depth, count, bytes;

    Snapshot(Class<?> type, long length, long depth, long count, long bytes) {
      this.type = type;
      this.length = length;
      this.depth = depth;
      this.count = count;
      this.bytes = bytes;
    }

    public Class<?> serialClass() { return type; }
    public long arrayLength() { return length; }
    public long depth() { return depth; }
    public long references() { return count; }
    public long streamBytes() { return bytes; }
  }

  void check(Class<?> type, int size, int depth) throws InvalidClassException {
    if (filter == null) return;
    ObjectInputFilter.Status result;
    RuntimeException cause = null;
    try {
      result = filter.checkInput(new Snapshot(type, size, (long) depth + parentDepth, references, bytes));
    } catch (RuntimeException ex) {
      result = ObjectInputFilter.Status.REJECTED;
      cause = ex;
    }
    if (result == null || result == ObjectInputFilter.Status.REJECTED) {
      InvalidClassException failure = new InvalidClassException("filter status: " + result);
      failure.initCause(cause);
      throw failure;
    }
  }

  void handle(int depth) throws InvalidClassException { check(null, -1, depth); }

  int array(ObjectStreamClass descriptor, int length, int depth) throws InvalidClassException {
    check(descriptor.forClass(), length, depth);
    return length;
  }

  void replacement(Object value, int depth) throws InvalidClassException {
    if (value != null) {
      Class<?> type = value.getClass();
      check(type, type.isArray() ? Array.getLength(value) : -1, depth);
    }
  }

  Class<?> resolve(ObjectInputStream stream, ObjectStreamClass descriptor, int depth)
      throws IOException, ClassNotFoundException {
    Class<?> type;
    try {
      type = stream.resolveClass(descriptor);
    } catch (ClassNotFoundException failure) {
      check(null, -1, depth);
      throw failure;
    }
    check(type, -1, depth);
    return type;
  }

  // The incoming superclass chain may skip local serializable classes.
  // Account for those at the descriptor's parent depth, without another
  // read or reference increment. The nearest resolved ancestor was checked
  // when its own descriptor was read.
  void localParents(Class<?> type, ObjectStreamClass resolved, int depth)
      throws InvalidClassException {
    Class<?> stop = resolved == null ? null : resolved.forClass();
    for (Class<?> parent = type.getSuperclass(); parent != null && parent != stop
        && Serializable.class.isAssignableFrom(parent); parent = parent.getSuperclass()) {
      check(parent, -1, depth + 1);
    }
  }

  Class<?> proxy(ObjectInputStream stream, String[] names, int depth)
      throws IOException, ClassNotFoundException {
    Class<?> type;
    try {
      type = stream.resolveProxyClass(names);
    } catch (ClassNotFoundException failure) {
      check(null, -1, depth);
      throw failure;
    }
    if (type != null && Proxy.isProxyClass(type)) {
      for (Class<?> face : type.getInterfaces()) check(face, -1, depth);
    }
    check(type, -1, depth);
    return type;
  }
}
