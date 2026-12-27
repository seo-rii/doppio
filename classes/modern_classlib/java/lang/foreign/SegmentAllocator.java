package java.lang.foreign;

import java.nio.charset.StandardCharsets;

@FunctionalInterface
public interface SegmentAllocator {
  MemorySegment allocate(long bytes, long alignment);
  default MemorySegment allocate(long bytes) { return allocate(bytes, 1); }
  default MemorySegment allocate(MemoryLayout layout) { return allocate(layout.byteSize(), layout.byteAlignment()); }
  default MemorySegment allocate(MemoryLayout layout, long n) { return allocate(MemoryLayout.sequenceLayout(n, layout)); }
  default MemorySegment allocateFrom(String value) {
    MemorySegment result = allocate(value.getBytes(StandardCharsets.UTF_8).length + 1L);
    result.setString(0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfByte layout, byte value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfByte layout, byte... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfChar layout, char value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfChar layout, char... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfShort layout, short value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfShort layout, short... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfInt layout, int value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfInt layout, int... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfFloat layout, float value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfFloat layout, float... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfLong layout, long value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfLong layout, long... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfDouble layout, double value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout.OfDouble layout, double... values) {
    MemorySegment result = allocate(layout, values.length);
    for (int i = 0; i < values.length; i++) result.setAtIndex(layout, i, values[i]);
    return result;
  }
}
