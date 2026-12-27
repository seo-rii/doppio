package java.lang.foreign;

import java.util.*;

public interface GroupLayout extends MemoryLayout {
  List<MemoryLayout> memberLayouts();
  GroupLayout withName(String name);
  GroupLayout withoutName();
  GroupLayout withByteAlignment(long alignment);
}

abstract class DoppioGroup extends DoppioLayout implements GroupLayout {
  private final List<MemoryLayout> fields;

  DoppioGroup(List<MemoryLayout> fields, boolean union, long alignment, String name) {
    super(size(fields, union), alignment, name);
    if (alignment < natural(fields)) throw new IllegalArgumentException("Member alignment");
    this.fields = fields;
  }
  static long natural(List<MemoryLayout> fields) {
    long n = 1;
    for (MemoryLayout field : fields) n = Math.max(n, field.byteAlignment());
    return n;
  }
  private static long size(List<MemoryLayout> fields, boolean union) {
    long size = 0;
    for (MemoryLayout field : fields) {
      if (union) size = Math.max(size, field.byteSize());
      else {
        if (size % field.byteAlignment() != 0) throw new IllegalArgumentException("Misaligned field");
        try { size = Math.addExact(size, field.byteSize()); }
        catch (ArithmeticException e) { throw new IllegalArgumentException(e); }
      }
    }
    return size;
  }
  public final List<MemoryLayout> memberLayouts() { return fields; }
  public final int hashCode() { return Objects.hash(getClass(), fields, alignment, label); }
  public final boolean equals(Object other) {
    if (other == null || other.getClass() != getClass()) return false;
    DoppioGroup that = (DoppioGroup)other;
    return fields.equals(that.fields) && alignment == that.alignment && Objects.equals(label, that.label);
  }
}
