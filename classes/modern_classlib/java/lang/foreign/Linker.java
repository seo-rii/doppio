package java.lang.foreign;

import java.lang.invoke.*;
import java.nio.ByteOrder;
import java.util.*;

public interface Linker {
  interface Option {}
  static Linker nativeLinker() { return DoppioLinker.INSTANCE; }
  SymbolLookup defaultLookup();
  MethodHandle downcallHandle(MemorySegment symbol, FunctionDescriptor descriptor, Option... options);
  MethodHandle downcallHandle(FunctionDescriptor descriptor, Option... options);
  MemorySegment upcallStub(MethodHandle target, FunctionDescriptor descriptor, Arena arena, Option... options);
}

/** Only the embedded unary i32 ABI is available. Never interpret a raw address as code. */
final class DoppioLinker implements Linker, SymbolLookup {
  static final DoppioLinker INSTANCE = new DoppioLinker();
  private final MemorySegment abs = Arena.global().allocate(0);

  public SymbolLookup defaultLookup() { return this; }
  public Optional<MemorySegment> find(String name) {
    return Objects.requireNonNull(name).equals("abs") ? Optional.of(abs) : Optional.empty();
  }
  private static boolean integer(MemoryLayout layout) {
    return layout instanceof ValueLayout.OfInt && layout.byteAlignment() == 4
        && ((ValueLayout)layout).order() == ByteOrder.nativeOrder();
  }
  private static void check(FunctionDescriptor descriptor, Option[] options) {
    if (options.length != 0 || descriptor.argumentLayouts().size() != 1
        || !integer(descriptor.argumentLayouts().get(0)) || !integer(descriptor.returnLayout().orElse(null)))
      throw new IllegalArgumentException("Only native-order int(int) is supported");
  }
  public MemorySegment upcallStub(MethodHandle target, FunctionDescriptor descriptor, Arena arena, Option... options) {
    check(descriptor, options);
    if (!target.type().equals(descriptor.toMethodType())) throw new IllegalArgumentException("Wrong callback type");
    DoppioSegment symbol = (DoppioSegment)arena.allocate(0);
    symbol.callback = target;
    return symbol;
  }
  public MethodHandle downcallHandle(MemorySegment symbol, FunctionDescriptor descriptor, Option... options) {
    validate((DoppioSegment)symbol);
    return downcallHandle(descriptor, options).bindTo(symbol);
  }
  public MethodHandle downcallHandle(FunctionDescriptor descriptor, Option... options) {
    check(descriptor, options);
    try {
      return MethodHandles.lookup().findStatic(DoppioLinker.class, "invoke",
          MethodType.methodType(int.class, MemorySegment.class, int.class));
    } catch (ReflectiveOperationException e) {
      throw new AssertionError(e);
    }
  }
  private static void validate(DoppioSegment symbol) {
    symbol.arena.check();
    if (symbol != INSTANCE.abs && symbol.callback == null) throw new IllegalArgumentException("Unknown symbol");
  }
  static int invoke(MemorySegment segment, int value) {
    DoppioSegment symbol = (DoppioSegment)segment;
    validate(symbol);
    return symbol == INSTANCE.abs ? abs0(value) : symbol.upcall0(value);
  }
  private static native int abs0(int value);
}
