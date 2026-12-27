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
  public long address() { return region.address + start; }
  public Optional<Object> heapBase() { return readOnly ? Optional.empty() : Optional.ofNullable(region.array); }
  public boolean isNative() { return region.array == null; }
  public boolean isReadOnly() { return readOnly; }
  public long byteSize() { return length; }
  public long maxByteAlignment() {
    if (!isNative()) return 1;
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
    if ((!isNative() && alignment > 1) || ((region.address + index) & (alignment - 1)) != 0)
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
