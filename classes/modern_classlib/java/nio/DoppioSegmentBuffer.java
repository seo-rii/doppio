package java.nio;

import java.lang.foreign.MemorySegment;
import java.lang.foreign.ValueLayout;

/** A scoped view. No address-to-heap conversion is performed. Even typed
 * slices keep the owning segment and validate it on every access. */
public final class DoppioSegmentBuffer extends ByteBuffer {
  private final MemorySegment segment;

  public DoppioSegmentBuffer(MemorySegment segment) {
    this(segment,-1,0,Math.toIntExact(segment.byteSize()));
  }
  private DoppioSegmentBuffer(MemorySegment segment, int mark, int position, int limit) {
    super(mark,position,limit,Math.toIntExact(segment.byteSize()));
    this.segment = segment;
    isReadOnly = segment.isReadOnly();
    address = segment.address();
  }
  public MemorySegment remainingSegment() { return segment.asSlice(position(),remaining()); }
  public static long baseAddress(Buffer buffer) { return buffer.address; }
  public static Object backing(Buffer b) {
    if (b instanceof ByteBuffer) return ((ByteBuffer)b).hb;
    if (b instanceof CharBuffer) return ((CharBuffer)b).hb;
    if (b instanceof ShortBuffer) return ((ShortBuffer)b).hb;
    if (b instanceof IntBuffer) return ((IntBuffer)b).hb;
    if (b instanceof LongBuffer) return ((LongBuffer)b).hb;
    if (b instanceof FloatBuffer) return ((FloatBuffer)b).hb;
    if (b instanceof DoubleBuffer) return ((DoubleBuffer)b).hb;
    return null;
  }
  public static int displacement(Buffer b) {
    if (b instanceof ByteBuffer) return ((ByteBuffer)b).offset;
    if (b instanceof CharBuffer) return ((CharBuffer)b).offset;
    if (b instanceof ShortBuffer) return ((ShortBuffer)b).offset;
    if (b instanceof IntBuffer) return ((IntBuffer)b).offset;
    if (b instanceof LongBuffer) return ((LongBuffer)b).offset;
    if (b instanceof FloatBuffer) return ((FloatBuffer)b).offset;
    if (b instanceof DoubleBuffer) return ((DoubleBuffer)b).offset;
    return 0;
  }
  public boolean isReadOnly() { return isReadOnly; }
  public boolean isDirect() { return true; }
  public ByteBuffer duplicate() { return new DoppioSegmentBuffer(segment,markValue(),position(),limit()); }
  public ByteBuffer slice() { return new DoppioSegmentBuffer(remainingSegment()); }
  public ByteBuffer asReadOnlyBuffer() {
    return new DoppioSegmentBuffer(segment.asReadOnly(),markValue(),position(),limit());
  }

  private void writable() { if (isReadOnly) throw new ReadOnlyBufferException(); }
  byte _get(int i) { return segment.get(ValueLayout.JAVA_BYTE,i); }
  void _put(int i, byte b) { writable(); segment.set(ValueLayout.JAVA_BYTE,i,b); }
  public byte get() { return _get(nextGetIndex()); }
  public byte get(int i) { return _get(checkIndex(i)); }
  public ByteBuffer put(byte b) { writable(); _put(nextPutIndex(),b); return this; }
  public ByteBuffer put(int i, byte b) { writable(); _put(checkIndex(i),b); return this; }
  public ByteBuffer compact() {
    writable();
    int n = remaining();
    MemorySegment.copy(segment,position(),segment,0,n);
    position(n);
    limit(capacity());
    discardMark();
    return this;
  }

  public char getChar() { return Bits.getChar(this,nextGetIndex(2),bigEndian); }
  public char getChar(int i) { return Bits.getChar(this,checkIndex(i,2),bigEndian); }
  public ByteBuffer putChar(char x) {
    writable(); Bits.putChar(this,nextPutIndex(2),x,bigEndian); return this;
  }
  public ByteBuffer putChar(int i, char x) {
    writable(); Bits.putChar(this,checkIndex(i,2),x,bigEndian); return this;
  }
  public CharBuffer asCharBuffer() {
    ByteBuffer view = slice();
    if (bigEndian) return isReadOnly ? new ByteBufferAsCharBufferRB(view) : new ByteBufferAsCharBufferB(view);
    return isReadOnly ? new ByteBufferAsCharBufferRL(view) : new ByteBufferAsCharBufferL(view);
  }

  public short getShort() { return Bits.getShort(this,nextGetIndex(2),bigEndian); }
  public short getShort(int i) { return Bits.getShort(this,checkIndex(i,2),bigEndian); }
  public ByteBuffer putShort(short x) {
    writable(); Bits.putShort(this,nextPutIndex(2),x,bigEndian); return this;
  }
  public ByteBuffer putShort(int i, short x) {
    writable(); Bits.putShort(this,checkIndex(i,2),x,bigEndian); return this;
  }
  public ShortBuffer asShortBuffer() {
    ByteBuffer view = slice();
    if (bigEndian) return isReadOnly ? new ByteBufferAsShortBufferRB(view) : new ByteBufferAsShortBufferB(view);
    return isReadOnly ? new ByteBufferAsShortBufferRL(view) : new ByteBufferAsShortBufferL(view);
  }

  public int getInt() { return Bits.getInt(this,nextGetIndex(4),bigEndian); }
  public int getInt(int i) { return Bits.getInt(this,checkIndex(i,4),bigEndian); }
  public ByteBuffer putInt(int x) {
    writable(); Bits.putInt(this,nextPutIndex(4),x,bigEndian); return this;
  }
  public ByteBuffer putInt(int i, int x) {
    writable(); Bits.putInt(this,checkIndex(i,4),x,bigEndian); return this;
  }
  public IntBuffer asIntBuffer() {
    ByteBuffer view = slice();
    if (bigEndian) return isReadOnly ? new ByteBufferAsIntBufferRB(view) : new ByteBufferAsIntBufferB(view);
    return isReadOnly ? new ByteBufferAsIntBufferRL(view) : new ByteBufferAsIntBufferL(view);
  }

  public long getLong() { return Bits.getLong(this,nextGetIndex(8),bigEndian); }
  public long getLong(int i) { return Bits.getLong(this,checkIndex(i,8),bigEndian); }
  public ByteBuffer putLong(long x) {
    writable(); Bits.putLong(this,nextPutIndex(8),x,bigEndian); return this;
  }
  public ByteBuffer putLong(int i, long x) {
    writable(); Bits.putLong(this,checkIndex(i,8),x,bigEndian); return this;
  }
  public LongBuffer asLongBuffer() {
    ByteBuffer view = slice();
    if (bigEndian) return isReadOnly ? new ByteBufferAsLongBufferRB(view) : new ByteBufferAsLongBufferB(view);
    return isReadOnly ? new ByteBufferAsLongBufferRL(view) : new ByteBufferAsLongBufferL(view);
  }

  public float getFloat() { return Bits.getFloat(this,nextGetIndex(4),bigEndian); }
  public float getFloat(int i) { return Bits.getFloat(this,checkIndex(i,4),bigEndian); }
  public ByteBuffer putFloat(float x) {
    writable(); Bits.putFloat(this,nextPutIndex(4),x,bigEndian); return this;
  }
  public ByteBuffer putFloat(int i, float x) {
    writable(); Bits.putFloat(this,checkIndex(i,4),x,bigEndian); return this;
  }
  public FloatBuffer asFloatBuffer() {
    ByteBuffer view = slice();
    if (bigEndian) return isReadOnly ? new ByteBufferAsFloatBufferRB(view) : new ByteBufferAsFloatBufferB(view);
    return isReadOnly ? new ByteBufferAsFloatBufferRL(view) : new ByteBufferAsFloatBufferL(view);
  }

  public double getDouble() { return Bits.getDouble(this,nextGetIndex(8),bigEndian); }
  public double getDouble(int i) { return Bits.getDouble(this,checkIndex(i,8),bigEndian); }
  public ByteBuffer putDouble(double x) {
    writable(); Bits.putDouble(this,nextPutIndex(8),x,bigEndian); return this;
  }
  public ByteBuffer putDouble(int i, double x) {
    writable(); Bits.putDouble(this,checkIndex(i,8),x,bigEndian); return this;
  }
  public DoubleBuffer asDoubleBuffer() {
    ByteBuffer view = slice();
    if (bigEndian) return isReadOnly ? new ByteBufferAsDoubleBufferRB(view) : new ByteBufferAsDoubleBufferB(view);
    return isReadOnly ? new ByteBufferAsDoubleBufferRL(view) : new ByteBufferAsDoubleBufferL(view);
  }
}
