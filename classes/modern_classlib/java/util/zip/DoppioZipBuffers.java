package java.util.zip;

import java.nio.ByteBuffer;
import java.nio.ReadOnlyBufferException;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.nio.file.attribute.FileTime;

/** Bridge heap and direct buffers to the retained streaming codec. The
 * caller's input position changes only when the codec consumes bytes. */
final class DoppioZipBuffers {
  private DoppioZipBuffers() {}

  static byte[] copy(ByteBuffer source) {
    byte[] bytes = new byte[source.remaining()];
    source.duplicate().get(bytes);
    return bytes;
  }

  static void consumed(ByteBuffer source, int remaining) {
    if (source != null) source.position(source.limit() - remaining);
  }

  static void setDictionary(Deflater codec, ByteBuffer dictionary) {
    codec.setDictionary(copy(dictionary));
    consumed(dictionary, 0);
  }

  static void setDictionary(Inflater codec, ByteBuffer dictionary) {
    codec.setDictionary(copy(dictionary));
    consumed(dictionary, 0);
  }

  static int deflate(Deflater codec, ByteBuffer destination) {
    return deflate(codec, destination, Deflater.NO_FLUSH);
  }

  static int deflate(Deflater codec, ByteBuffer destination, int flush) {
    if (destination.isReadOnly()) throw new ReadOnlyBufferException();
    byte[] out = new byte[destination.remaining()];
    int written = codec.deflate(out, 0, out.length, flush);
    destination.put(out, 0, written);
    return written;
  }

  static int inflate(Inflater codec, ByteBuffer destination) throws DataFormatException {
    if (destination.isReadOnly()) throw new ReadOnlyBufferException();
    byte[] out = new byte[destination.remaining()];
    long before = codec.getBytesWritten();
    try {
      int written = codec.inflate(out, 0, out.length);
      destination.put(out, 0, written);
      return written;
    } catch (DataFormatException invalid) {
      destination.put(out, 0, (int) (codec.getBytesWritten() - before));
      throw invalid;
    }
  }

  static void ensureOpen(long address, String type) {
    if (address == 0) throw new IllegalStateException(type + " has been closed");
  }

  // ZIP stores local time at two-second resolution. The high word in
  // the retained entry holds the additional milliseconds.
  static long dosTime(LocalDateTime value) {
    int year = value.getYear() - 1980;
    if (year < 0 || year > 127) return 0x210000;
    long millis = (value.getSecond() & 1) * 1000 + value.getNano() / 1_000_000;
    return (millis << 32) | ((long) year << 25) | (value.getMonthValue() << 21)
        | (value.getDayOfMonth() << 16) | (value.getHour() << 11)
        | (value.getMinute() << 5) | (value.getSecond() >>> 1);
  }

  static FileTime extendedTime(LocalDateTime value) {
    return dosTime(value) == 0x210000
        ? FileTime.from(value.atZone(ZoneId.systemDefault()).toInstant()) : null;
  }

  static LocalDateTime localTime(long bits, FileTime extended) {
    if (extended != null) return LocalDateTime.ofInstant(extended.toInstant(), ZoneId.systemDefault());
    int value = (int) bits;
    return LocalDateTime.of(1980 + (value >>> 25), (value >>> 21) & 15, (value >>> 16) & 31,
        (value >>> 11) & 31, (value >>> 5) & 63, (value & 31) << 1).plusNanos((bits >>> 32) * 1_000_000);
  }
}
