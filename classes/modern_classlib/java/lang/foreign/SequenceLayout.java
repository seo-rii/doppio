package java.lang.foreign;

import java.util.Objects;

public interface SequenceLayout extends MemoryLayout {
  long elementCount();
  MemoryLayout elementLayout();
  SequenceLayout withElementCount(long count);
  SequenceLayout withName(String name);
  SequenceLayout withoutName();
  SequenceLayout withByteAlignment(long alignment);

  default SequenceLayout flatten() {
    long count = elementCount();
    MemoryLayout element = elementLayout();
    while (element instanceof SequenceLayout) {
      SequenceLayout nested = (SequenceLayout)element;
      try { count = Math.multiplyExact(count, nested.elementCount()); }
      catch (ArithmeticException overflow) { throw new IllegalArgumentException(overflow); }
      element = nested.elementLayout();
    }
    return MemoryLayout.sequenceLayout(count, element);
  }

  default SequenceLayout reshape(long... dimensions) {
    if (dimensions.length == 0) throw new IllegalArgumentException();
    SequenceLayout flat = flatten();
    long[] shape = dimensions;
    long product = 1;
    int infer = -1;
    for (int i = 0; i < shape.length; i++) {
      if (shape[i] == -1 && infer < 0) infer = i;
      else {
        if (shape[i] <= 0) throw new IllegalArgumentException();
        try { product = Math.multiplyExact(product, shape[i]); }
        catch (ArithmeticException overflow) { throw new IllegalArgumentException(overflow); }
      }
    }
    if (infer < 0) {
      if (product != flat.elementCount()) throw new IllegalArgumentException();
    } else {
      if (flat.elementCount() % product != 0) throw new IllegalArgumentException();
      shape[infer] = flat.elementCount() / product;
    }
    MemoryLayout result = flat.elementLayout();
    for (int i = shape.length - 1; i >= 0; i--)
      result = MemoryLayout.sequenceLayout(shape[i], result);
    return (SequenceLayout)result;
  }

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
