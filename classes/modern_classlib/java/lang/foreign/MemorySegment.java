package java.lang.foreign;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

public interface MemorySegment {
  static MemorySegment ofBuffer(java.nio.Buffer buffer) { return DoppioSegment.ofBuffer(buffer); }
  java.nio.ByteBuffer asByteBuffer();
  MemorySegment reinterpret(long newSize);
  MemorySegment reinterpret(Arena arena, java.util.function.Consumer<MemorySegment> cleanup);
  MemorySegment reinterpret(long newSize, Arena arena, java.util.function.Consumer<MemorySegment> cleanup);
  interface Scope { boolean isAlive(); }
  MemorySegment NULL = ofAddress(0);
  static MemorySegment ofAddress(long address) {
    return new DoppioSegment(DoppioArena.GLOBAL, new DoppioRegion(address), 0, 0, false);
  }
  default MemorySegment get(AddressLayout layout, long offset) {
    return ((DoppioSegment)this).readAddress(layout, offset);
  }
  default void set(AddressLayout layout, long offset, MemorySegment value) {
    ((DoppioSegment)this).writeAddress(layout, offset, value);
  }
  default MemorySegment getAtIndex(AddressLayout layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(AddressLayout layout, long index, MemorySegment value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  long address();
  Optional<Object> heapBase();
  boolean isNative();
  Scope scope();
  boolean isAccessibleBy(Thread thread);
  long byteSize();
  long maxByteAlignment();
  MemorySegment asSlice(long offset, long size);
  default MemorySegment asSlice(long offset) { return asSlice(offset, byteSize() - offset); }
  MemorySegment asReadOnly();
  boolean isReadOnly();
  MemorySegment fill(byte value);
  default MemorySegment copyFrom(MemorySegment source) {
    copy(source, 0, this, 0, source.byteSize());
    return this;
  }
  static void copy(MemorySegment source, long from, MemorySegment target, long to, long count) {
    DoppioSegment.transfer(source, ValueLayout.JAVA_BYTE, from, target, ValueLayout.JAVA_BYTE, to, count);
  }

  static void copy(MemorySegment source, ValueLayout srcLayout, long from,
                   MemorySegment target, ValueLayout dstLayout, long to, long count) {
    DoppioSegment.transfer(source, srcLayout, from, target, dstLayout, to, count);
  }

  static void copy(MemorySegment source, ValueLayout layout, long offset, Object array, int index, int count) {
    DoppioSegment target = DoppioSegment.arrayView(array, layout);
    copy(source, layout, offset, target, layout.withOrder(java.nio.ByteOrder.nativeOrder()),
        index * layout.byteSize(), count);
  }

  static void copy(Object array, int index, MemorySegment target, ValueLayout layout, long offset, int count) {
    DoppioSegment source = DoppioSegment.arrayView(array, layout);
    copy(source, layout.withOrder(java.nio.ByteOrder.nativeOrder()), index * layout.byteSize(),
        target, layout, offset, count);
  }

  static long mismatch(MemorySegment a, long fromA, long toA, MemorySegment b, long fromB, long toB) {
    return a.asSlice(fromA, toA - fromA).mismatch(b.asSlice(fromB, toB - fromB));
  }

  long mismatch(MemorySegment other);
  Optional<MemorySegment> asOverlappingSlice(MemorySegment other);
  MemorySegment asSlice(long offset, long size, long byteAlignment);
  default MemorySegment asSlice(long offset, MemoryLayout layout) {
    return asSlice(offset, layout.byteSize(), layout.byteAlignment());
  }
  java.util.Spliterator<MemorySegment> spliterator(MemoryLayout layout);
  default java.util.stream.Stream<MemorySegment> elements(MemoryLayout layout) {
    return java.util.stream.StreamSupport.stream(spliterator(layout), false);
  }
  default boolean isMapped() { return false; }
  default boolean isLoaded() { throw new UnsupportedOperationException("Not a mapped segment"); }
  default void load() { throw new UnsupportedOperationException("Not a mapped segment"); }
  default void unload() { throw new UnsupportedOperationException("Not a mapped segment"); }
  default void force() { throw new UnsupportedOperationException("Not a mapped segment"); }

  static MemorySegment ofArray(byte[] data) { return DoppioSegment.ofArray(data, 1); }
  static MemorySegment ofArray(char[] data) { return DoppioSegment.ofArray(data, 2); }
  static MemorySegment ofArray(short[] data) { return DoppioSegment.ofArray(data, 2); }
  static MemorySegment ofArray(int[] data) { return DoppioSegment.ofArray(data, 4); }
  static MemorySegment ofArray(long[] data) { return DoppioSegment.ofArray(data, 8); }
  static MemorySegment ofArray(float[] data) { return DoppioSegment.ofArray(data, 4); }
  static MemorySegment ofArray(double[] data) { return DoppioSegment.ofArray(data, 8); }

  byte[] toArray(ValueLayout.OfByte layout);
  default char[] toArray(ValueLayout.OfChar layout) {
    return (char[])((DoppioSegment)this).arrayCopy(layout);
  }
  default short[] toArray(ValueLayout.OfShort layout) {
    return (short[])((DoppioSegment)this).arrayCopy(layout);
  }
  default int[] toArray(ValueLayout.OfInt layout) {
    return (int[])((DoppioSegment)this).arrayCopy(layout);
  }
  default long[] toArray(ValueLayout.OfLong layout) {
    return (long[])((DoppioSegment)this).arrayCopy(layout);
  }
  default float[] toArray(ValueLayout.OfFloat layout) {
    return (float[])((DoppioSegment)this).arrayCopy(layout);
  }
  default double[] toArray(ValueLayout.OfDouble layout) {
    return (double[])((DoppioSegment)this).arrayCopy(layout);
  }
  String getString(long offset);
  String getString(long offset, java.nio.charset.Charset charset);
  default void setString(long offset, String value) {
    setString(offset, value, StandardCharsets.UTF_8);
  }
  default void setString(long offset, String value, java.nio.charset.Charset charset) {
    ((DoppioSegment)this).put(offset, DoppioSegment.encode(value, charset));
  }

  default byte get(ValueLayout.OfByte layout, long offset) {
    return (byte)((DoppioSegment)this).read(layout, offset);
  }
  default void set(ValueLayout.OfByte layout, long offset, byte value) {
    ((DoppioSegment)this).write(layout, offset, value);
  }
  default byte getAtIndex(ValueLayout.OfByte layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfByte layout, long index, byte value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default boolean get(ValueLayout.OfBoolean layout, long offset) {
    return ((DoppioSegment)this).read(layout, offset) != 0;
  }
  default void set(ValueLayout.OfBoolean layout, long offset, boolean value) {
    ((DoppioSegment)this).write(layout, offset, value ? 1 : 0);
  }
  default boolean getAtIndex(ValueLayout.OfBoolean layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfBoolean layout, long index, boolean value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default char get(ValueLayout.OfChar layout, long offset) {
    return (char)((DoppioSegment)this).read(layout, offset);
  }
  default void set(ValueLayout.OfChar layout, long offset, char value) {
    ((DoppioSegment)this).write(layout, offset, value);
  }
  default char getAtIndex(ValueLayout.OfChar layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfChar layout, long index, char value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default short get(ValueLayout.OfShort layout, long offset) {
    return (short)((DoppioSegment)this).read(layout, offset);
  }
  default void set(ValueLayout.OfShort layout, long offset, short value) {
    ((DoppioSegment)this).write(layout, offset, value);
  }
  default short getAtIndex(ValueLayout.OfShort layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfShort layout, long index, short value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default int get(ValueLayout.OfInt layout, long offset) {
    return (int)((DoppioSegment)this).read(layout, offset);
  }
  default void set(ValueLayout.OfInt layout, long offset, int value) {
    ((DoppioSegment)this).write(layout, offset, value);
  }
  default int getAtIndex(ValueLayout.OfInt layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfInt layout, long index, int value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default float get(ValueLayout.OfFloat layout, long offset) {
    return Float.intBitsToFloat((int)((DoppioSegment)this).read(layout, offset));
  }
  default void set(ValueLayout.OfFloat layout, long offset, float value) {
    ((DoppioSegment)this).write(layout, offset, Float.floatToRawIntBits(value));
  }
  default float getAtIndex(ValueLayout.OfFloat layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfFloat layout, long index, float value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default long get(ValueLayout.OfLong layout, long offset) {
    return ((DoppioSegment)this).read(layout, offset);
  }
  default void set(ValueLayout.OfLong layout, long offset, long value) {
    ((DoppioSegment)this).write(layout, offset, value);
  }
  default long getAtIndex(ValueLayout.OfLong layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfLong layout, long index, long value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }

  default double get(ValueLayout.OfDouble layout, long offset) {
    return Double.longBitsToDouble(((DoppioSegment)this).read(layout, offset));
  }
  default void set(ValueLayout.OfDouble layout, long offset, double value) {
    ((DoppioSegment)this).write(layout, offset, Double.doubleToRawLongBits(value));
  }
  default double getAtIndex(ValueLayout.OfDouble layout, long index) {
    return get(layout, DoppioSegment.offset(layout, index));
  }
  default void setAtIndex(ValueLayout.OfDouble layout, long index, double value) {
    set(layout, DoppioSegment.offset(layout, index), value);
  }
}
