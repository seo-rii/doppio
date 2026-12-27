package java.lang.foreign;

import java.util.Objects;
import java.util.Optional;

/** Fixed-size layouts in the guest VM address space. */
public interface MemoryLayout {
  long byteSize();
  long byteAlignment();
  Optional<String> name();
  MemoryLayout withByteAlignment(long alignment);
  MemoryLayout withName(String name);
  MemoryLayout withoutName();

  default long scale(long offset, long index) {
    if (offset < 0 || index < 0) throw new IllegalArgumentException();
    return Math.addExact(offset, Math.multiplyExact(index, byteSize()));
  }

  static SequenceLayout sequenceLayout(long count, MemoryLayout element) {
    return new SequenceLayout.Sequence(count, Objects.requireNonNull(element), element.byteAlignment(), null);
  }
}

abstract class DoppioLayout implements MemoryLayout {
  final long size, alignment;
  final String label;
  DoppioLayout(long size, long alignment, String name) {
    if (size < 0 || alignment <= 0 || (alignment & (alignment - 1)) != 0) throw new IllegalArgumentException();
    this.size = size;
    this.alignment = alignment;
    this.label = name;
  }
  public final long byteSize() { return size; }
  public final long byteAlignment() { return alignment; }
  public final Optional<String> name() { return Optional.ofNullable(label); }
}
