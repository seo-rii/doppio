package java.lang.foreign;

import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

final class DoppioPath implements MemoryLayout.PathElement {
  private final boolean group;
  private final String name;
  private final long index, step;
  DoppioPath(boolean group, String name, long index) {
    this(group, name, index, 0);
    if (index < 0 && (group || index != -1)) throw new IllegalArgumentException();
  }
  private DoppioPath(boolean group, String name, long index, long step) {
    this.group = group;
    this.name = name;
    this.index = index;
    this.step = step;
  }
  static DoppioPath range(long start, long step) {
    if (start < 0 || step == 0) throw new IllegalArgumentException();
    return new DoppioPath(false, null, start, step);
  }

  // Do not expand a sequence into its individual elements. Every open path
  // contributes exactly one index coordinate, in outer-to-inner order.
  private static final class Dimension {
    final long first, stride, count, width;
    Dimension(SequenceLayout sequence, long first, long stride) {
      this.first = first;
      this.stride = stride;
      width = sequence.elementLayout().byteSize();
      count = sequence.elementCount();
    }
    long at(long index) {
      if (index < 0) throw new IndexOutOfBoundsException();
      long element;
      try {
        element = Math.addExact(first, Math.multiplyExact(index, stride));
      } catch (ArithmeticException overflow) { throw new IndexOutOfBoundsException(); }
      if (element < 0 || element >= count) throw new IndexOutOfBoundsException();
      return Math.multiplyExact(width, element);
    }
  }

  public static final class Location {
    final MemoryLayout root;
    final List<Dimension> dimensions = new ArrayList<>();
    MemoryLayout layout;
    long offset;
    Location(MemoryLayout layout) { this.root = this.layout = layout; }

    public long byteOffset(long base, long[] indices) {
      long relative = offset;
      for (int i = 0; i < indices.length; i++)
        relative = Math.addExact(relative, dimensions.get(i).at(indices[i]));
      return Math.addExact(base, relative);
    }

    public MemorySegment slice(MemorySegment segment, long base, long[] indices) {
      long relative = byteOffset(0, indices);
      // Check the full enclosing layout, even when the selected member fits.
      return segment.asSlice(base, root).asSlice(relative, layout);
    }

    MethodHandle handle(boolean slice) {
      try {
        MethodType type = slice
            ? MethodType.methodType(MemorySegment.class, MemorySegment.class, long.class, long[].class)
            : MethodType.methodType(long.class, long.class, long[].class);
        return MethodHandles.publicLookup().findVirtual(Location.class, slice ? "slice" : "byteOffset", type)
            .bindTo(this).asCollector(long[].class, dimensions.size());
      } catch (ReflectiveOperationException error) { throw new AssertionError(error); }
    }
  }

  enum Operation { SELECT, FIXED, HANDLE }

  static Location resolve(MemoryLayout start, Operation operation, MemoryLayout.PathElement[] elements) {
    Location target = new Location(start);
    for (MemoryLayout.PathElement element : elements)
      ((DoppioPath)Objects.requireNonNull(element)).follow(target, operation);
    return target;
  }

  private void follow(Location target, Operation operation) {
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
      if (index < 0 && operation != Operation.FIXED) {
        if (operation == Operation.HANDLE) target.dimensions.add(new Dimension(sequence, 0, 1));
      } else if (index >= 0 && index < sequence.elementCount()
          && operation != Operation.SELECT && (step == 0 || operation == Operation.HANDLE)) {
        if (step == 0) target.offset = sequence.elementLayout().scale(target.offset, index);
        else target.dimensions.add(new Dimension(sequence, index, step));
      } else throw new IllegalArgumentException("Invalid sequence path");
      target.layout = sequence.elementLayout();
      return;
    }
    throw new IllegalArgumentException("Invalid layout path");
  }
  public int hashCode() { return Objects.hash(group, name, index, step); }
  public boolean equals(Object other) {
    if (!(other instanceof DoppioPath)) return false;
    DoppioPath that = (DoppioPath)other;
    return group == that.group && index == that.index && step == that.step && Objects.equals(name, that.name);
  }
}
