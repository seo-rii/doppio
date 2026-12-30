package java.lang.foreign;

import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.Optional;

final class DoppioSegment implements MemorySegment {
  final DoppioArena arena;
  DoppioLinker.Function function;
  native Object upcall0(String signature, long[] words);
  Object dispatch(long[] words) throws Throwable { return DoppioLinker.dispatch(this, words); }
  long nativeCallback(long[] words, MemorySegment[] views, byte[] records, byte[] output) throws Throwable {
    arena.check();
    Object[] args = new Object[words.length];
    try (Arena temporary=records.length==0 ? null : Arena.ofConfined()) {
      int offset=0;
      for (int i=0;i<words.length;i++) {
        MemoryLayout layout=function.callbackType.argumentLayouts().get(i);
        if (layout instanceof AddressLayout) {
          args[i]=DoppioNativeCall.pointer(words[i],(AddressLayout)layout,views);
        } else if (layout instanceof GroupLayout) {
          if (layout.byteSize()!=words[i]) throw new IllegalArgumentException("Struct argument size mismatch");
          MemorySegment value=temporary.allocate(layout);
          value.copyFrom(MemorySegment.ofArray(records).asSlice(offset,words[i]));
          DoppioNativeCall.restorePointers(layout,value,views);
          offset+=Math.toIntExact(words[i]);
          args[i]=value;
        } else args[i]=DoppioLinker.scalar(DoppioLinker.kind(layout),words[i]);
      }
      Object result=function.target.invokeWithArguments(args);
      if (output.length!=0) {
        MemoryLayout layout=function.callbackType.returnLayout().get();
        if (layout.byteSize()!=output.length)
          throw new IllegalArgumentException("Struct result size mismatch");
        MemorySegment bytes=MemorySegment.ofArray(output);
        DoppioSegment returned=(DoppioSegment)result;
        bytes.copyFrom(returned.asSlice(0,output.length));
        for (long slot : DoppioNativeCall.addresses(layout)) {
          long token=callbackPointer(returned.trackedPointer(slot),views);
          bytes.set(ValueLayout.JAVA_LONG_UNALIGNED,slot,token);
        }
        return 0;
      }
      char kind=function.signature.charAt(0);
      if (kind!='P') return kind=='V' ? 0 : DoppioLinker.bits(kind,result);
      return callbackPointer((DoppioSegment)result,views);
    }
  }
  private static long callbackPointer(DoppioSegment returned,MemorySegment[] views) {
    returned.arena.check();
    if (returned.address()==0) return 0;
    for (int i=1;i<views.length;i++) {
      DoppioSegment input=(DoppioSegment)views[i];
      if (input==null || input.region!=returned.region) continue;
      long delta=returned.start-input.start;
      if (delta>=0 && delta<=input.length) return ((long)i<<32)|delta;
    }
    throw new IllegalArgumentException("Callback pointer outside downcall inputs");
  }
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
  static MemorySegment ofBuffer(Buffer source) {
    java.util.Objects.requireNonNull(source);
    if (source instanceof DoppioSegmentBuffer) return ((DoppioSegmentBuffer)source).remainingSegment();
    Object array = DoppioSegmentBuffer.backing(source);
    if (array != null) {
      int width = source instanceof ByteBuffer ? 1 : source instanceof CharBuffer || source instanceof ShortBuffer ? 2 :
          source instanceof FloatBuffer || source instanceof IntBuffer ? 4 : 8;
      int start = Math.multiplyExact(DoppioSegmentBuffer.displacement(source)+source.position(),width);
      return new DoppioSegment(DoppioArena.GLOBAL,new DoppioRegion(array,width),start,
          Math.multiplyExact(source.remaining(),width),source.isReadOnly());
    }
    if (source instanceof ByteBuffer) {
      ByteBuffer view = ((ByteBuffer)source).slice();
      return new DoppioSegment(DoppioArena.GLOBAL,new DoppioRegion(view),0,view.remaining(),view.isReadOnly());
    }
    throw new IllegalArgumentException("Non-contiguous buffer");
  }

  public ByteBuffer asByteBuffer() {
    arena.check();
    ByteBuffer buffer;
    if (region.array instanceof byte[]) buffer = ByteBuffer.wrap((byte[])region.array,start,length).slice();
    else if (region.array != null) throw new UnsupportedOperationException("Not a byte array");
    else if (region.buffer != null && arena == DoppioArena.GLOBAL) {
      buffer = region.buffer.duplicate();
      buffer.position(start);
      buffer.limit(Math.addExact(start,length));
      buffer = buffer.slice();
    } else buffer = new DoppioSegmentBuffer(this);
    return readOnly ? buffer.asReadOnlyBuffer() : buffer;
  }

  public MemorySegment reinterpret(long size) { return reinterpret(size,arena,null); }
  public MemorySegment reinterpret(Arena scope, java.util.function.Consumer<MemorySegment> cleanup) {
    return reinterpret(length,scope,cleanup);
  }
  public MemorySegment reinterpret(long size, Arena scope, java.util.function.Consumer<MemorySegment> cleanup) {
    DoppioArena destination = (DoppioArena)java.util.Objects.requireNonNull(scope);
    if (!isNative()) throw new UnsupportedOperationException("Heap segment");
    if (size < 0 || size > Integer.MAX_VALUE-start) throw new IllegalArgumentException("Invalid size");
    arena.check();
    destination.check();
    DoppioSegment copy = new DoppioSegment(destination,region,start,(int)size,readOnly);
    copy.function = function;
    if (cleanup != null) {
      DoppioSegment actionView = new DoppioSegment(DoppioArena.GLOBAL,region,start,(int)size,false);
      destination.onClose(() -> cleanup.accept(actionView));
    }
    return copy;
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
    int first = a.check(srcOffset, byteCount, srcLayout.byteAlignment(), false);
    int dest = b.check(dstOffset, byteCount, dstLayout.byteAlignment(), true);
    // Snapshot once before a potentially overlapping copy. Avoid locking
    // two arenas at the same time, including for opposite-direction copies.
    boolean swapBytes = size > 1 && srcLayout.order() != dstLayout.order();
    byte[] bytes;
    java.util.Map<Integer,Pointer> pointers = null;
    synchronized (a.arena) {
      bytes = a.asSlice(srcOffset, byteCount).toArray(ValueLayout.JAVA_BYTE);
      // Copy only complete pointer slots, with their original lifetime
      // and bounds. A byte permutation is not an address copy unless the
      // operation explicitly converts between aligned address elements.
      if (a.region.pointers != null && byteCount >= 8) {
        for (java.util.Map.Entry<Integer,Pointer> entry : a.region.pointers.entrySet()) {
          int delta = entry.getKey() - first;
          if (delta < 0 || delta > byteCount - 8) continue;
          if (swapBytes && (!(srcLayout instanceof AddressLayout) ||
              !(dstLayout instanceof AddressLayout) || delta % 8 != 0)) continue;
          if (pointers == null) pointers = new java.util.HashMap<>();
          pointers.put(dest + delta, entry.getValue());
        }
      }
    }
    if (swapBytes) {
      for (int base = 0; base < bytes.length; base += size) {
        for (int left = base, right = base + (int)size - 1; left < right; left++, right--) {
          byte swap = bytes[left];
          bytes[left] = bytes[right];
          bytes[right] = swap;
        }
      }
    }
    synchronized (b.arena) {
      b.put(dstOffset, bytes);
      if (pointers != null) {
        if (b.region.pointers == null) b.region.pointers = pointers;
        else b.region.pointers.putAll(pointers);
      }
    }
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
  public boolean isMapped() { return region.mapping != null; }
  private java.nio.MappedByteBuffer mapped() {
    if (!isMapped()) throw new UnsupportedOperationException("Not a mapped segment");
    arena.check();
    return region.mapping;
  }
  public boolean isLoaded() { return mapped().isLoaded(); }
  public void load() { mapped().load(); }
  // Guest mappings are resident heap pages. An eviction request is advisory.
  public void unload() { mapped(); }
  public void force() { mapped().force(); }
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
  // A raw number cannot create a view into VM memory. A typed pointer store
  // preserves the original bounds and read-only flag without extending an
  // automatic arena's lifetime. Even aliases must still match the stored bits.
  static final class Pointer {
    final java.lang.ref.WeakReference<DoppioArena> owner;
    final java.lang.ref.WeakReference<DoppioRegion> allocation;
    final int start, length;
    final boolean readOnly;
    Pointer(DoppioSegment target) {
      owner = new java.lang.ref.WeakReference<>(target.arena);
      allocation = new java.lang.ref.WeakReference<>(target.region);
      start = target.start;
      length = target.length;
      readOnly = target.readOnly;
    }
    MemorySegment resolve(long address, MemoryLayout layout) {
      DoppioArena arena = owner.get();
      DoppioRegion region = allocation.get();
      if (arena == null || region == null) throw new IllegalStateException("Expired address target");
      arena.check();
      if (region.address + start != address) throw new UnsupportedOperationException("Untracked address");
      MemorySegment value = new DoppioSegment(arena, region, start, length, readOnly);
      return layout==null ? value : value.asSlice(0, layout);
    }
  }

  private void forgetPointers(int base, int count) {
    if (region.pointers == null || count == 0) return;
    java.util.Iterator<Integer> slots = region.pointers.keySet().iterator();
    while (slots.hasNext()) {
      int slot = slots.next();
      if (slot < base + count && slot + 8 > base) slots.remove();
    }
  }

  void writeAddress(AddressLayout layout, long offset, MemorySegment target) {
    if (!target.isNative()) throw new IllegalArgumentException("Heap segment address");
    synchronized (arena) {
      write(layout, offset, target.address());
      int slot = start + (int)offset;
      if (target.byteSize() == 0) {
        if (region.pointers != null) region.pointers.remove(slot);
      } else {
        if (region.pointers == null) region.pointers = new java.util.HashMap<>();
        region.pointers.put(slot, new Pointer((DoppioSegment)target));
      }
    }
  }

  DoppioSegment trackedPointer(long offset) {
    synchronized (arena) {
      long address=read(ValueLayout.ADDRESS,offset);
      if (address==0) return (DoppioSegment)MemorySegment.NULL;
      Pointer pointer=region.pointers==null ? null : region.pointers.get(start+(int)offset);
      if (pointer==null) throw new IllegalArgumentException("Untracked struct pointer");
      return (DoppioSegment)pointer.resolve(address,null);
    }
  }

  MemorySegment readAddress(AddressLayout layout, long offset) {
    synchronized (arena) {
      long address = read(layout, offset);
      MemoryLayout target = layout.targetLayout().orElse(null);
      if (target == null || target.byteSize() == 0) return MemorySegment.ofAddress(address);
      if ((address & (target.byteAlignment() - 1)) != 0) throw new IllegalArgumentException("Misaligned target");
      Pointer pointer = region.pointers == null ? null : region.pointers.get(start + (int)offset);
      if (pointer == null) throw new UnsupportedOperationException("Untracked address");
      return pointer.resolve(address, target);
    }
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
      forgetPointers(base, size);
      if (size > 1 && size == region.width && base % size == 0) {
        if (layout.order() != ByteOrder.nativeOrder()) bits = Long.reverseBytes(bits) >>> (64 - size * 8);
        region.putWord(base / size, bits);
        return;
      }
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
      forgetPointers(start, length);
      for (int i = 0; i < length; i++) region.put(start + i, value);
    }
    return this;
  }
  void put(long offset, byte[] data) {
    synchronized (arena) {
      int base = check(offset, data.length, 1, true);
      forgetPointers(base, data.length);
      region.putBytes(base, data);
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
  static int terminator(java.nio.charset.Charset charset) {
    switch (charset.name()) {
      case "US-ASCII": case "ISO-8859-1": case "UTF-8": return 1;
      case "UTF-16": case "UTF-16LE": case "UTF-16BE": return 2;
      case "UTF-32": case "UTF-32LE": case "UTF-32BE": return 4;
      default: throw new IllegalArgumentException("Unsupported charset: " + charset);
    }
  }

  static byte[] encode(String value, java.nio.charset.Charset charset) {
    int width = terminator(charset);
    byte[] bytes = value.getBytes(charset);
    return java.util.Arrays.copyOf(bytes, Math.addExact(width, bytes.length));
  }

  public String getString(long offset) { return getString(offset, StandardCharsets.UTF_8); }
  public String getString(long offset, java.nio.charset.Charset charset) {
    int width = terminator(charset);
    synchronized (arena) {
      int base = check(offset, 0, 1, false);
      for (int i = base; i <= start + length - width; i += width) {
        int part = 0;
        while (part < width && region.get(i + part) == 0) part++;
        if (part != width) continue;
        byte[] data = new byte[i - base];
        for (int j = 0; j < data.length; j++) data[j] = region.get(base + j);
        return new String(data, charset);
      }
      throw new IndexOutOfBoundsException("Missing string terminator");
    }
  }
}
