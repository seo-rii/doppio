package java.lang.foreign;

import java.nio.*;
import sun.nio.ch.DirectBuffer;

/** An owning allocation or a live view of a primitive array. */
final class DoppioRegion {
  private static final boolean LITTLE = ByteOrder.nativeOrder() == ByteOrder.LITTLE_ENDIAN;
  final Object array;
  final int width;
  final long address;
  ByteBuffer buffer;

  DoppioRegion(ByteBuffer bytes) {
    array = null;
    width = 1;
    buffer = bytes;
    address = DoppioSegmentBuffer.baseAddress(bytes);
  }

  java.util.Map<Integer, DoppioSegment.Pointer> pointers;
  DoppioRegion(long rawAddress) {
    array = null;
    width = 1;
    address = rawAddress;
  }

  DoppioRegion(int bytes, int alignment) {
    array = null;
    width = 1;
    address = allocate0(bytes, alignment);
  }
  DoppioRegion(Object data, int elementBytes) {
    array = data;
    width = elementBytes;
    address = 0;
  }

  MappedByteBuffer mapping;
  DoppioRegion(MappedByteBuffer mapping) {
    this(((DirectBuffer)mapping).address());
    this.mapping = mapping;
  }

  void release() {
    if (mapping == null) release0();
    else {
      sun.misc.Cleaner cleaner = ((DirectBuffer)mapping).cleaner();
      if (cleaner != null) cleaner.clean();
    }
  }

  private long word(int index) {
    if (array instanceof char[]) return ((char[])array)[index];
    if (array instanceof short[]) return ((short[])array)[index];
    if (array instanceof int[]) return ((int[])array)[index];
    if (array instanceof long[]) return ((long[])array)[index];
    if (array instanceof float[]) return Float.floatToRawIntBits(((float[])array)[index]);
    return Double.doubleToRawLongBits(((double[])array)[index]);
  }

  private int shift(int index) {
    int part = index % width;
    return (LITTLE ? part : width - 1 - part) * 8;
  }

  byte get(int index) {
    if (buffer != null) return buffer.get(index);
    if (mapping != null) return mapping.get(index);
    if (array == null) return read0(index);
    if (array instanceof byte[]) return ((byte[])array)[index];
    return (byte)(word(index / width) >>> shift(index));
  }

  void put(int index, byte value) {
    if (buffer != null) { buffer.put(index,value); return; }
    if (mapping != null) { mapping.put(index, value); return; }
    if (array == null) {
      write0(index, value);
      return;
    }
    if (array instanceof byte[]) {
      ((byte[])array)[index] = value;
      return;
    }
    int element = index / width, shift = shift(index);
    long updated = (word(element) & ~(255L << shift)) | ((value & 255L) << shift);
    putWord(element, updated);
  }

  // Assemble a complete floating point word before updating a live array:
  // intermediate byte writes can turn a finite value into a NaN and lose bits.
  void putWord(int element, long updated) {
    if (array instanceof char[]) ((char[])array)[element] = (char)updated;
    else if (array instanceof short[]) ((short[])array)[element] = (short)updated;
    else if (array instanceof int[]) ((int[])array)[element] = (int)updated;
    else if (array instanceof long[]) ((long[])array)[element] = updated;
    else if (array instanceof float[]) ((float[])array)[element] = Float.intBitsToFloat((int)updated);
    else ((double[])array)[element] = Double.longBitsToDouble(updated);
  }

  void putBytes(int at, byte[] bytes) {
    int i = 0;
    if (width > 1) {
      while (i < bytes.length && (at + i) % width != 0) {
        put(at + i, bytes[i]);
        i++;
      }
      while (i <= bytes.length - width) {
        long bits = 0;
        for (int j = 0; j < width; j++)
          bits |= (bytes[i + j] & 255L) << shift(j);
        putWord((at + i) / width, bits);
        i += width;
      }
    }
    for (; i < bytes.length; i++) put(at + i, bytes[i]);
  }

  private native long allocate0(int bytes, int alignment);
  private native void release0();
  private native byte read0(int index);
  private native void write0(int index, byte value);
}
