package java.lang.foreign;

import java.util.List;
import java.util.Objects;

final class DoppioPath implements MemoryLayout.PathElement {
  private final boolean group;
  private final String name;
  private final long index;
  DoppioPath(boolean group, String name, long index) {
    this.group = group;
    this.name = name;
    this.index = index;
    if (index < 0 && (group || index != -1)) throw new IllegalArgumentException();
  }
  static final class Location {
    MemoryLayout layout;
    long offset;
    Location(MemoryLayout layout) { this.layout = layout; }
  }
  static Location resolve(MemoryLayout start, boolean offsets, MemoryLayout.PathElement[] elements) {
    Location target = new Location(start);
    for (MemoryLayout.PathElement element : elements) ((DoppioPath)Objects.requireNonNull(element)).follow(target, offsets);
    return target;
  }
  private void follow(Location target, boolean offsets) {
    if (group && target.layout instanceof GroupLayout) {
      List<MemoryLayout> members = ((GroupLayout)target.layout).memberLayouts();
      for (int i = 0; i < members.size(); i++) {
        MemoryLayout member = members.get(i);
        if (name == null ? index == i : name.equals(member.name().orElse(null))) {
          target.layout = member;
          return;
        }
        if (target.layout instanceof StructLayout) target.offset = Math.addExact(target.offset, member.byteSize());
      }
    }
    if (!group && target.layout instanceof SequenceLayout) {
      SequenceLayout sequence = (SequenceLayout)target.layout;
      if (offsets ? index >= 0 && index < sequence.elementCount() : index == -1) {
        target.layout = sequence.elementLayout();
        if (offsets) target.offset = target.layout.scale(target.offset, index);
        return;
      }
    }
    throw new IllegalArgumentException("Invalid layout path");
  }
  public int hashCode() { return Objects.hash(group, name, index); }
  public boolean equals(Object other) {
    if (!(other instanceof DoppioPath)) return false;
    DoppioPath that = (DoppioPath)other;
    return group == that.group && index == that.index && Objects.equals(name, that.name);
  }
}
