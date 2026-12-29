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

  default java.lang.invoke.MethodHandle scaleHandle() {
    try {
      return java.lang.invoke.MethodHandles.publicLookup().findVirtual(MemoryLayout.class, "scale",
          java.lang.invoke.MethodType.methodType(long.class, long.class, long.class)).bindTo(this);
    } catch (ReflectiveOperationException error) { throw new AssertionError(error); }
  }

  default java.lang.invoke.MethodHandle byteOffsetHandle(PathElement... path) {
    return DoppioPath.resolve(this, DoppioPath.Operation.HANDLE, path).handle(false);
  }

  default java.lang.invoke.MethodHandle sliceHandle(PathElement... path) {
    return DoppioPath.resolve(this, DoppioPath.Operation.HANDLE, path).handle(true);
  }

  default java.lang.invoke.VarHandle varHandle(PathElement... path) {
    return DoppioPath.resolve(this, DoppioPath.Operation.VARIABLE, path).variable(false);
  }

  default java.lang.invoke.VarHandle arrayElementVarHandle(PathElement... path) {
    return DoppioPath.resolve(this, DoppioPath.Operation.VARIABLE, path).variable(true);
  }

  interface PathElement {
    static PathElement dereferenceElement() { return DoppioPath.dereference(); }
    static PathElement sequenceElement(long start, long step) { return DoppioPath.range(start, step); }
    static PathElement groupElement(String name) { return new DoppioPath(true, Objects.requireNonNull(name), 0); }
    static PathElement groupElement(long index) { return new DoppioPath(true, null, index); }
    static PathElement sequenceElement() { return new DoppioPath(false, null, -1); }
    static PathElement sequenceElement(long index) {
      if (index < 0) throw new IllegalArgumentException();
      return new DoppioPath(false, null, index);
    }
  }

  default long byteOffset(PathElement... path) { return DoppioPath.resolve(this, DoppioPath.Operation.FIXED, path).offset; }
  default MemoryLayout select(PathElement... path) { return DoppioPath.resolve(this, DoppioPath.Operation.SELECT, path).layout; }

  static PaddingLayout paddingLayout(long size) { return new DoppioPadding(size, 1, null); }
  static StructLayout structLayout(MemoryLayout... elements) {
    java.util.List<MemoryLayout> fields = java.util.List.of(elements);
    return new DoppioStruct(fields, DoppioGroup.natural(fields), null);
  }
  static UnionLayout unionLayout(MemoryLayout... elements) {
    java.util.List<MemoryLayout> fields = java.util.List.of(elements);
    return new DoppioUnion(fields, DoppioGroup.natural(fields), null);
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
  public final String toString() {
    String name=label==null ? "" : "("+label+")";
    if (this instanceof PaddingLayout) return "x"+size+name;
    long natural;
    String text;
    if (this instanceof ValueLayout) {
      ValueLayout value=(ValueLayout)this;
      Class<?> type=value.carrier();
      char kind=type==boolean.class ? 'z' : type==long.class ? 'j' :
          this instanceof AddressLayout ? 'a' : type.getName().charAt(0);
      if (value.order()==java.nio.ByteOrder.BIG_ENDIAN) kind=Character.toUpperCase(kind);
      natural=size;
      text=String.valueOf(kind)+size;
      if (this instanceof AddressLayout) {
        MemoryLayout target=((AddressLayout)this).targetLayout().orElse(null);
        if (target!=null) name+=":"+target;
      }
    } else if (this instanceof SequenceLayout) {
      SequenceLayout sequence=(SequenceLayout)this;
      natural=sequence.elementLayout().byteAlignment();
      text="["+sequence.elementCount()+":"+sequence.elementLayout()+"]";
    } else {
      GroupLayout group=(GroupLayout)this;
      natural=DoppioGroup.natural(group.memberLayouts());
      java.util.StringJoiner fields=new java.util.StringJoiner(this instanceof UnionLayout ? "|" : "","[","]");
      for (MemoryLayout field : group.memberLayouts()) fields.add(field.toString());
      text=fields.toString();
    }
    return (natural==alignment ? "" : alignment+"%")+text+name;
  }
  public final long byteSize() { return size; }
  public final long byteAlignment() { return alignment; }
  public final Optional<String> name() { return Optional.ofNullable(label); }
}
