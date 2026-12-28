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
  private static final DoppioPath POINTER = new DoppioPath(false,null,-2,0);
  static DoppioPath dereference() { return POINTER; }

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
    private Location indirect;
    int dimensionCount() { return dimensions.size() + (indirect == null ? 0 : indirect.dimensionCount()); }
    private MemoryLayout leaf() { return indirect == null ? layout : indirect.leaf(); }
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
      if (indirect != null) {
        int count = dimensions.size();
        long displacement = byteOffset(0,java.util.Arrays.copyOf(indices,count));
        MemorySegment nested = segment.asSlice(base,root).get((AddressLayout)layout,displacement);
        return indirect.slice(nested,0,java.util.Arrays.copyOfRange(indices,count,indices.length));
      }
      long relative = byteOffset(0, indices);
      // Check the full enclosing layout, even when the selected member fits.
      return segment.asSlice(base, root).asSlice(relative, layout);
    }

    java.lang.invoke.VarHandle variable(boolean array) {
      if (!(leaf() instanceof ValueLayout)) throw new IllegalArgumentException("Path must select a value");
      ValueLayout value = (ValueLayout)leaf();
      Class<?>[] types = new Class<?>[dimensionCount() + (array ? 3 : 2)];
      types[0] = MemorySegment.class;
      java.util.Arrays.fill(types, 1, types.length, long.class);
      try {
        MethodHandle access = MethodHandles.publicLookup().findVirtual(Location.class, "access",
            MethodType.methodType(Object.class, boolean.class, int.class, Object[].class)).bindTo(this);
        access = MethodHandles.insertArguments(access, 0, Boolean.valueOf(array));
        return new java.lang.invoke.DoppioLayoutHandle(value.carrier(), types, access,
            value.byteAlignment() >= value.byteSize());
      } catch (ReflectiveOperationException error) { throw new AssertionError(error); }
    }

    public Object access(boolean array, int family, Object[] args) {
      DoppioSegment segment = (DoppioSegment)Objects.requireNonNull(args[0]);
      long base = (Long)args[1];
      int cursor = 2;
      if (array) base = root.scale(base, (Long)args[cursor++]);
      long[] indices = new long[dimensionCount()];
      for (int i = 0; i < indices.length; i++) indices[i] = (Long)args[cursor++];
      ValueLayout value = (ValueLayout)leaf();
      synchronized (segment.arena) {
        DoppioSegment target = (DoppioSegment)slice(segment, base, indices);
        if (family == 1) {
          store(target, value, args[cursor]);
          return null;
        }
        Object previous = load(target, value);
        if (family == 0) return previous;
        Object next = args[cursor];
        if (family == 2 || family == 3) {
          boolean equal = bits(previous) == bits(next);
          if (target.isReadOnly()) throw new IllegalArgumentException("Read-only segment");
          if (equal) store(target, value, args[cursor + 1]);
          return family == 2 ? Boolean.valueOf(equal) : previous;
        }
        if (family >= 5) {
          long a = bits(previous), b = bits(next);
          long result = family == 5 ? a + b : family == 6 ? a | b : family == 7 ? a & b : a ^ b;
          if (previous instanceof MemorySegment) next = MemorySegment.ofAddress(result);
          else if (previous instanceof Integer) next = Integer.valueOf((int)result);
          else next = Long.valueOf(result);
        }
        store(target, value, next);
        return previous;
      }
    }

    private static long bits(Object value) {
      if (value instanceof Float) return Float.floatToRawIntBits((Float)value);
      if (value instanceof Double) return Double.doubleToRawLongBits((Double)value);
      if (value instanceof MemorySegment) return ((MemorySegment)value).address();
      return ((Number)value).longValue();
    }

    private static Object load(MemorySegment s, ValueLayout l) {
      if (l instanceof ValueLayout.OfBoolean) return s.get((ValueLayout.OfBoolean)l, 0);
      if (l instanceof ValueLayout.OfByte) return s.get((ValueLayout.OfByte)l, 0);
      if (l instanceof ValueLayout.OfShort) return s.get((ValueLayout.OfShort)l, 0);
      if (l instanceof ValueLayout.OfChar) return s.get((ValueLayout.OfChar)l, 0);
      if (l instanceof ValueLayout.OfInt) return s.get((ValueLayout.OfInt)l, 0);
      if (l instanceof ValueLayout.OfLong) return s.get((ValueLayout.OfLong)l, 0);
      if (l instanceof ValueLayout.OfFloat) return s.get((ValueLayout.OfFloat)l, 0);
      if (l instanceof ValueLayout.OfDouble) return s.get((ValueLayout.OfDouble)l, 0);
      return s.get((AddressLayout)l, 0);
    }

    private static void store(MemorySegment s, ValueLayout l, Object value) {
      if (l instanceof ValueLayout.OfBoolean) s.set((ValueLayout.OfBoolean)l, 0, (boolean)value);
      else if (l instanceof ValueLayout.OfByte) s.set((ValueLayout.OfByte)l, 0, (byte)value);
      else if (l instanceof ValueLayout.OfShort) s.set((ValueLayout.OfShort)l, 0, (short)value);
      else if (l instanceof ValueLayout.OfChar) s.set((ValueLayout.OfChar)l, 0, (char)value);
      else if (l instanceof ValueLayout.OfInt) s.set((ValueLayout.OfInt)l, 0, (int)value);
      else if (l instanceof ValueLayout.OfLong) s.set((ValueLayout.OfLong)l, 0, (long)value);
      else if (l instanceof ValueLayout.OfFloat) s.set((ValueLayout.OfFloat)l, 0, (float)value);
      else if (l instanceof ValueLayout.OfDouble) s.set((ValueLayout.OfDouble)l, 0, (double)value);
      else s.set((AddressLayout)l, 0, (MemorySegment)value);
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

  enum Operation { SELECT, FIXED, HANDLE, VARIABLE }

  static Location resolve(MemoryLayout start, Operation operation, MemoryLayout.PathElement[] elements) {
    Location target = new Location(start);
    Location current = target;
    for (MemoryLayout.PathElement element : elements) {
      if (element == POINTER) {
        if (operation != Operation.VARIABLE || !(current.layout instanceof AddressLayout))
          throw new IllegalArgumentException("Expected a dereferenceable address");
        MemoryLayout pointee = ((AddressLayout)current.layout).targetLayout().orElseThrow(IllegalArgumentException::new);
        current.indirect = new Location(pointee);
        current = current.indirect;
      } else {
        ((DoppioPath)Objects.requireNonNull(element)).follow(current,
            operation == Operation.VARIABLE ? Operation.HANDLE : operation);
      }
    }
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
