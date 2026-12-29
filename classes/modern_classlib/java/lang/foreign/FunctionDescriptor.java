package java.lang.foreign;

import java.lang.invoke.MethodType;
import java.util.*;

public interface FunctionDescriptor {
  Optional<MemoryLayout> returnLayout();
  List<MemoryLayout> argumentLayouts();
  MethodType toMethodType();

  static FunctionDescriptor of(MemoryLayout result, MemoryLayout... args) {
    return new DoppioDescriptor(Objects.requireNonNull(result), args);
  }
  static FunctionDescriptor ofVoid(MemoryLayout... args) {
    return new DoppioDescriptor(null, args);
  }
  default FunctionDescriptor changeReturnLayout(MemoryLayout result) {
    return of(result, argumentLayouts().toArray(new MemoryLayout[0]));
  }
  default FunctionDescriptor dropReturnLayout() {
    return ofVoid(argumentLayouts().toArray(new MemoryLayout[0]));
  }
  default FunctionDescriptor appendArgumentLayouts(MemoryLayout... more) {
    return insertArgumentLayouts(argumentLayouts().size(), more);
  }
  default FunctionDescriptor insertArgumentLayouts(int index, MemoryLayout... more) {
    List<MemoryLayout> args = new ArrayList<>(argumentLayouts());
    args.addAll(index, Arrays.asList(more));
    return new DoppioDescriptor(returnLayout().orElse(null), args.toArray(new MemoryLayout[0]));
  }
}

final class DoppioDescriptor implements FunctionDescriptor {
  private final MemoryLayout result;
  private final List<MemoryLayout> args;
  DoppioDescriptor(MemoryLayout result, MemoryLayout[] args) {
    this.result = result;
    this.args = List.of(args);
    if (result instanceof PaddingLayout || this.args.stream().anyMatch(x -> x instanceof PaddingLayout))
      throw new IllegalArgumentException("Unexpected padding layout");
  }
  public boolean equals(Object other) {
    if (!(other instanceof DoppioDescriptor)) return false;
    DoppioDescriptor that=(DoppioDescriptor)other;
    return Objects.equals(result,that.result) && args.equals(that.args);
  }
  public int hashCode() { return Objects.hash(args,result); }
  public String toString() {
    StringBuilder text=new StringBuilder("(");
    for (MemoryLayout arg : args) text.append(arg);
    return text.append(')').append(result==null ? "v" : result.toString()).toString();
  }
  public Optional<MemoryLayout> returnLayout() { return Optional.ofNullable(result); }
  public List<MemoryLayout> argumentLayouts() { return args; }
  private static Class<?> carrier(MemoryLayout layout) {
    if (layout instanceof GroupLayout || layout instanceof SequenceLayout) return MemorySegment.class;
    if (!(layout instanceof ValueLayout)) throw new IllegalArgumentException("Scalar layout required");
    return ((ValueLayout)layout).carrier();
  }
  public MethodType toMethodType() {
    Class<?>[] types = new Class<?>[args.size()];
    for (int i = 0; i < types.length; i++) types[i] = carrier(args.get(i));
    return MethodType.methodType(result == null ? void.class : carrier(result), types);
  }
}
