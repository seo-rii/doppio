package java.lang.foreign;

import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.Optional;

final class DoppioSegment implements MemorySegment {
  final DoppioArena arena;
  DoppioLinker.Function function;
  native Object upcall0(String signature, long[] words);
  Object dispatch(long[] words) throws Throwable { return DoppioLinker.dispatch(this, words); }
  private final DoppioRegion region;
  private final int start, length;
  private final boolean readOnly;
  DoppioSegment(DoppioArena arena, DoppioRegion region, int start, int length, boolean readOnly) {
    this.arena = arena;
    this.region = region;
    this.start = start;
    this.length = length;
    this.readOnly = readOnly;
  }
  static DoppioSegment ofArray(Object array, int width) {
    int length = Math.multiplyExact(java.lang.reflect.Array.getLength(array), width);
    return new DoppioSegment(DoppioArena.GLOBAL, new DoppioRegion(array, width), 0, length, false);
  }

  static DoppioSegment arrayView(Object array, ValueLayout layout) {
    Class<?> component = array.getClass().getComponentType();
    if (component == null || component != layout.carrier() || component == boolean.class)
      throw new IllegalArgumentException("Wrong primitive array type");
    return ofArray(array, (int)layout.byteSize());
  }

  public boolean equals(Object other) {
    if (!(other instanceof DoppioSegment)) return false;
    DoppioSegment that = (DoppioSegment)other;
    return region.array == that.region.array && address() == that.address();
  }

  public int hashCode() { return 31 * System.identityHashCode(region.array) + Long.hashCode(address()); }

  public Optional<MemorySegment> asOverlappingSlice(MemorySegment other) {
    DoppioSegment that = (DoppioSegment)other;
    if (region.array != that.region.array) return Optional.empty();
    long from = Math.max(address(), that.address());
    long to = Math.min(address() + length, that.address() + that.length);
    if (address() >= that.address() + that.length || that.address() >= address() + length) return Optional.empty();
    return Optional.of(asSlice(from - address(), to - from));
  }

  public MemorySegment asSlice(long offset, long size, long alignment) {
    if (alignment <= 0 || (alignment & (alignment - 1)) != 0) throw new IllegalArgumentException();
    MemorySegment view = asSlice(offset, size);
    if (view.maxByteAlignment() < alignment) throw new IllegalArgumentException("Misaligned slice");
    return view;
  }

  public java.util.Spliterator<MemorySegment> spliterator(MemoryLayout layout) {
    final long size = layout.byteSize();
    if (size == 0 || size % layout.byteAlignment() != 0 || length % size != 0
        || maxByteAlignment() < layout.byteAlignment()) throw new IllegalArgumentException();
    return new java.util.Spliterators.AbstractSpliterator<MemorySegment>(length / size,
        java.util.Spliterator.ORDERED | java.util.Spliterator.NONNULL |
        java.util.Spliterator.IMMUTABLE | java.util.Spliterator.SIZED) {
      private long position;
      public long estimateSize() { return (length - position) / size; }
      public boolean tryAdvance(java.util.function.Consumer<? super MemorySegment> action) {
        Objects.requireNonNull(action);
        if (position == length) return false;
        MemorySegment element = asSlice(position, size);
        position += size;
        action.accept(element);
        return true;
      }
    };
  }

  static void transfer(MemorySegment source, ValueLayout srcLayout, long srcOffset,
                       MemorySegment target, ValueLayout dstLayout, long dstOffset, long count) {
    long size = srcLayout.byteSize();
    if (size != dstLayout.byteSize() || srcLayout.byteAlignment() > size || dstLayout.byteAlignment() > size)
      throw new IllegalArgumentException("Incompatible element layouts");
    if (count < 0 || count > Integer.MAX_VALUE / size) throw new IndexOutOfBoundsException();
    int byteCount = (int)(size * count);
    DoppioSegment a = (DoppioSegment)source;
    DoppioSegment b = (DoppioSegment)target;
    a.check(srcOffset, byteCount, srcLayout.byteAlignment(), false);
    b.check(dstOffset, byteCount, dstLayout.byteAlignment(), true);
    // Snapshot once before a potentially overlapping copy. Avoid locking
    // two arenas at the same time, including for opposite-direction copies.
    byte[] bytes = a.asSlice(srcOffset, byteCount).toArray(ValueLayout.JAVA_BYTE);
    if (size > 1 && srcLayout.order() != dstLayout.order()) {
      for (int base = 0; base < bytes.length; base += size) {
        for (int left = base, right = base + (int)size - 1; left < right; left++, right--) {
          byte swap = bytes[left];
          bytes[left] = bytes[right];
          bytes[right] = swap;
        }
      }
    }
    b.put(dstOffset, bytes);
  }

  Object arrayCopy(ValueLayout layout) {
    long size = layout.byteSize();
    if (length % size != 0) throw new IllegalStateException("Partial trailing element");
    int count = (int)(length / size);
    Object result = java.lang.reflect.Array.newInstance(layout.carrier(), count);
    MemorySegment.copy(this, layout, 0, result, 0, count);
    return result;
  }

  private byte byteAt(int index) {
    synchronized (arena) {
      arena.check();
      return region.get(start + index);
    }
  }

  public long mismatch(MemorySegment other) {
    DoppioSegment that = (DoppioSegment)other;
    arena.check();
    that.arena.check();
    int common = Math.min(length, that.length);
    for (int i = 0; i < common; i++) if (byteAt(i) != that.byteAt(i)) return i;
    return length == that.length ? -1 : common;
  }

  public long address() { return region.address + start; }
  public Optional<Object> heapBase() { return readOnly ? Optional.empty() : Optional.ofNullable(region.array); }
  public boolean isNative() { return region.array == null; }
  public boolean isReadOnly() { return readOnly; }
  public long byteSize() { return length; }
  public long maxByteAlignment() {
    if (!isNative()) return start == 0 ? region.width : Math.min(region.width, Integer.lowestOneBit(start));
    return address() == 0 ? 1L << 62 : Long.lowestOneBit(address());
  }
  public Scope scope() { return arena; }
  public boolean isAccessibleBy(Thread thread) {
    Objects.requireNonNull(thread);
    return arena.owner == null || arena.owner == thread;
  }
  private DoppioSegment view(int index, int bytes, boolean immutable) {
    DoppioSegment segment = new DoppioSegment(arena, region, index, bytes, immutable);
    if (index == start) segment.function = function;
    return segment;
  }
  public MemorySegment asReadOnly() {
    return readOnly ? this : view(start, length, true);
  }
  private int bounds(long offset, long bytes) {
    if (offset < 0 || bytes < 0 || offset > length - bytes) throw new IndexOutOfBoundsException();
    return start + (int)offset;
  }
  public MemorySegment asSlice(long offset, long size) {
    return view(bounds(offset, size), (int)size, readOnly);
  }
  static long offset(ValueLayout layout, long index) {
    long size = layout.byteSize();
    if (layout.byteAlignment() > size) throw new IllegalArgumentException();
    if (index < 0 || index > Integer.MAX_VALUE / size) throw new IndexOutOfBoundsException();
    return index * size;
  }
  int check(long offset, long size, long alignment, boolean writing) {
    if (writing && readOnly) throw new IllegalArgumentException("Read-only segment");
    int index = bounds(offset, size);
    if ((!isNative() && alignment > region.width) || ((region.address + index) & (alignment - 1)) != 0)
      throw new IllegalArgumentException("Misaligned access");
    arena.check();
    return index;
  }
  long read(ValueLayout layout, long offset) {
    synchronized (arena) {
      int size = Math.toIntExact(layout.byteSize());
      int base = check(offset, size, layout.byteAlignment(), false);
      boolean little = layout.order() == ByteOrder.LITTLE_ENDIAN;
      long bits = 0;
      for (int i = 0; i < size; i++) {
        int index = base + (little ? size - 1 - i : i);
        bits = (bits << 8) | (region.get(index) & 255L);
      }
      return bits;
    }
  }
  void write(ValueLayout layout, long offset, long bits) {
    synchronized (arena) {
      int size = Math.toIntExact(layout.byteSize());
      int base = check(offset, size, layout.byteAlignment(), true);
      boolean little = layout.order() == ByteOrder.LITTLE_ENDIAN;
      for (int i = 0; i < size; i++) {
        region.put(base + (little ? i : size - 1 - i), (byte)bits);
        bits >>>= 8;
      }
    }
  }
  public MemorySegment fill(byte value) {
    synchronized (arena) {
      check(0, length, 1, true);
      for (int i = 0; i < length; i++) region.put(start + i, value);
    }
    return this;
  }
  void put(long offset, byte[] data) {
    synchronized (arena) {
      int base = check(offset, data.length, 1, true);
      for (int i = 0; i < data.length; i++) region.put(base + i, data[i]);
    }
  }
  public byte[] toArray(ValueLayout.OfByte layout) {
    synchronized (arena) {
      check(0, length, layout.byteAlignment(), false);
      byte[] bytes = new byte[length];
      for (int i = 0; i < length; i++) bytes[i] = region.get(start + i);
      return bytes;
    }
  }
  public String getString(long offset) {
    synchronized (arena) {
      int base = check(offset, 0, 1, false);
      int i = base;
      while (i < start + length && region.get(i) != 0) i++;
      if (i == start + length) throw new IndexOutOfBoundsException();
      byte[] data = new byte[i - base];
      for (int j = 0; j < data.length; j++) data[j] = region.get(base + j);
      return new String(data, StandardCharsets.UTF_8);
    }
  }
}
