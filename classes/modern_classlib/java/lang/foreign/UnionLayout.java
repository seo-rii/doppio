package java.lang.foreign;

import java.util.*;

public interface UnionLayout extends GroupLayout {
  UnionLayout withName(String name);
  UnionLayout withoutName();
  UnionLayout withByteAlignment(long alignment);
}

final class DoppioUnion extends DoppioGroup implements UnionLayout {
  DoppioUnion(List<MemoryLayout> fields, long alignment, String label) {
    super(fields, true, alignment, label);
  }
  public UnionLayout withName(String name) {
    return new DoppioUnion(memberLayouts(), alignment, Objects.requireNonNull(name));
  }
  public UnionLayout withoutName() { return new DoppioUnion(memberLayouts(), alignment, null); }
  public UnionLayout withByteAlignment(long n) { return new DoppioUnion(memberLayouts(), n, label); }
}
