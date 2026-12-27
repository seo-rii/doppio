package java.lang.foreign;

/** An owning allocation. Slices share this identity, never a raw address. */
final class DoppioRegion {
  final byte[] array;
  final long address;

  DoppioRegion(int bytes, int alignment) {
    array = null;
    address = allocate0(bytes, alignment);
  }
  DoppioRegion(byte[] data) {
    array = data;
    address = 0;
  }
  void release() { release0(); }
  byte get(int index) { return array == null ? read0(index) : array[index]; }
  void put(int index, byte value) {
    if (array == null) write0(index, value);
    else array[index] = value;
  }
  private native long allocate0(int bytes, int alignment);
  private native void release0();
  private native byte read0(int index);
  private native void write0(int index, byte value);
}
