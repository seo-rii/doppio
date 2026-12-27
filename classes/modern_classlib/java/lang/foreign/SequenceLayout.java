package java.lang.foreign;

import java.util.Objects;

public interface SequenceLayout extends MemoryLayout {
  long elementCount();
  MemoryLayout elementLayout();
  SequenceLayout withElementCount(long count);
  SequenceLayout withName(String name);
  SequenceLayout withoutName();
  SequenceLayout withByteAlignment(long alignment);

  final class Sequence extends DoppioLayout implements SequenceLayout {
    private final long count;
    private final MemoryLayout element;
    Sequence(long count, MemoryLayout element, long alignment, String name) {
      super(length(count, element), alignment, name);
      if (alignment < element.byteAlignment()) throw new IllegalArgumentException();
      this.count = count;
      this.element = element;
    }
    private static long length(long n, MemoryLayout layout) {
      if (n < 0 || layout.byteSize() % layout.byteAlignment() != 0) throw new IllegalArgumentException();
      try { return Math.multiplyExact(n, layout.byteSize()); }
      catch (ArithmeticException e) { throw new IllegalArgumentException(e); }
    }
    public long elementCount() { return count; }
    public MemoryLayout elementLayout() { return element; }
    public SequenceLayout withElementCount(long n) { return new Sequence(n, element, alignment, label); }
    public SequenceLayout withByteAlignment(long n) { return new Sequence(count, element, n, label); }
    public SequenceLayout withName(String name) { return new Sequence(count, element, alignment, Objects.requireNonNull(name)); }
    public SequenceLayout withoutName() { return new Sequence(count, element, alignment, null); }
    public int hashCode() { return Objects.hash(count, element, alignment, label); }
    public boolean equals(Object other) {
      if (!(other instanceof Sequence)) return false;
      Sequence that = (Sequence) other;
      return count == that.count && alignment == that.alignment && element.equals(that.element)
          && Objects.equals(label, that.label);
    }
  }
}
