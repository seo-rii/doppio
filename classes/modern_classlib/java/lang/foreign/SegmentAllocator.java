package java.lang.foreign;

import java.nio.charset.StandardCharsets;

@FunctionalInterface
public interface SegmentAllocator {
  MemorySegment allocate(long bytes, long alignment);
  static SegmentAllocator prefixAllocator(MemorySegment segment) {
    java.util.Objects.requireNonNull(segment);
    return (bytes, alignment) -> {
      if (bytes < 0) throw new IllegalArgumentException();
      return segment.asSlice(0, bytes, alignment);
    };
  }

  static SegmentAllocator slicingAllocator(MemorySegment segment) {
    java.util.Objects.requireNonNull(segment);
    return new SegmentAllocator() {
      private long position;
      public MemorySegment allocate(long bytes, long alignment) {
        if (bytes < 0 || alignment <= 0 || (alignment & (alignment - 1)) != 0)
          throw new IllegalArgumentException();
        long padding = -(segment.address() + position) & (alignment - 1);
        if (padding > segment.byteSize() - position) throw new IndexOutOfBoundsException();
        long from = position + padding;
        MemorySegment result = segment.asSlice(from, bytes, alignment);
        position = from + bytes;
        return result;
      }
    };
  }

  default MemorySegment allocate(long bytes) { return allocate(bytes, 1); }
  default MemorySegment allocate(MemoryLayout layout) { return allocate(layout.byteSize(), layout.byteAlignment()); }
  default MemorySegment allocate(MemoryLayout layout, long n) { return allocate(MemoryLayout.sequenceLayout(n, layout)); }
  default MemorySegment allocateFrom(String value) {
    return allocateFrom(value, StandardCharsets.UTF_8);
  }
  default MemorySegment allocateFrom(String value, java.nio.charset.Charset charset) {
    byte[] bytes = DoppioSegment.encode(value, charset);
    return allocate(bytes.length).copyFrom(MemorySegment.ofArray(bytes));
  }
  default MemorySegment allocateFrom(AddressLayout layout, MemorySegment value) {
    MemorySegment result = allocate(layout);
    result.set(layout, 0, value);
    return result;
  }
  default MemorySegment allocateFrom(ValueLayout layout, MemorySegment source, ValueLayout sourceLayout,
                                     long sourceOffset, long elements) {
    MemorySegment result = allocate(layout, elements);
    MemorySegment.copy(source, sourceLayout, sourceOffset, result, layout, 0, elements);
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
