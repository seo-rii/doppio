package java.lang.foreign;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

public interface MemorySegment {
  interface Scope { boolean isAlive(); }
  MemorySegment NULL = new DoppioSegment(DoppioArena.GLOBAL, new DoppioRegion(null), 0, 0, false);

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
  static MemorySegment ofArray(byte[] data) {
    return new DoppioSegment(DoppioArena.GLOBAL, new DoppioRegion(data), 0, data.length, false);
  }
  static void copy(MemorySegment source, long from, MemorySegment target, long to, long count) {
    DoppioSegment a = (DoppioSegment)source.asSlice(from, count);
    DoppioSegment b = (DoppioSegment)target.asSlice(to, count);
    a.check(0, count, 1, false);
    b.check(0, count, 1, true);
    // Snapshot before writing, including when two independently created
    // segments refer to the same array. Never hold two arena locks together.
    b.put(0, a.toArray(ValueLayout.JAVA_BYTE));
  }
  byte[] toArray(ValueLayout.OfByte layout);
  String getString(long offset);
  default void setString(long offset, String value) {
    byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
    ((DoppioSegment)this).put(offset, java.util.Arrays.copyOf(bytes, Math.addExact(1, bytes.length)));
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
