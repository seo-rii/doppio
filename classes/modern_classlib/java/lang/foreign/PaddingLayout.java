package java.lang.foreign;

import java.util.*;

public interface PaddingLayout extends MemoryLayout {
  PaddingLayout withName(String name);
  PaddingLayout withoutName();
  PaddingLayout withByteAlignment(long alignment);
}

final class DoppioPadding extends DoppioLayout implements PaddingLayout {
  DoppioPadding(long size, long alignment, String name) {
    super(size, alignment, name);
    if (size == 0) throw new IllegalArgumentException();
  }
  public PaddingLayout withName(String name) {
    return new DoppioPadding(size, alignment, Objects.requireNonNull(name));
  }
  public PaddingLayout withoutName() { return new DoppioPadding(size, alignment, null); }
  public PaddingLayout withByteAlignment(long n) { return new DoppioPadding(size, n, label); }
  public int hashCode() { return Objects.hash(size, alignment, label); }
  public boolean equals(Object other) {
    if (!(other instanceof DoppioPadding)) return false;
    DoppioPadding that = (DoppioPadding)other;
    return size == that.size && alignment == that.alignment && Objects.equals(label, that.label);
  }
}
