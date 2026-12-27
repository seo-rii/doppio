package java.lang.foreign;

import java.util.*;

public interface StructLayout extends GroupLayout {
  StructLayout withName(String name);
  StructLayout withoutName();
  StructLayout withByteAlignment(long alignment);
}

final class DoppioStruct extends DoppioGroup implements StructLayout {
  DoppioStruct(List<MemoryLayout> fields, long alignment, String label) {
    super(fields, false, alignment, label);
  }
  public StructLayout withName(String name) {
    return new DoppioStruct(memberLayouts(), alignment, Objects.requireNonNull(name));
  }
  public StructLayout withoutName() { return new DoppioStruct(memberLayouts(), alignment, null); }
  public StructLayout withByteAlignment(long n) { return new DoppioStruct(memberLayouts(), n, label); }
}
