package java.lang.foreign;

import java.lang.invoke.*;

public interface Linker {
  interface Option {
    static Option captureCallState(String... names) {
      for (String name : names) {
        if (!java.util.Objects.requireNonNull(name).equals("errno"))
          throw new IllegalArgumentException("Unknown capture state: " + name);
      }
      return new DoppioOption(0,names.length == 0 ? 0 : 1);
    }
    static StructLayout captureStateLayout() {
      return MemoryLayout.structLayout(ValueLayout.JAVA_INT.withName("errno"));
    }
    static Option critical(boolean allowHeapAccess) { return new DoppioOption(1,allowHeapAccess ? 1 : 0); }
    static Option firstVariadicArg(int index) {
      if (index < 0) throw new IllegalArgumentException("Negative argument index");
      return new DoppioOption(2,index);
    }
  }
  static Linker nativeLinker() { return DoppioLinker.INSTANCE; }
  java.util.Map<String, MemoryLayout> canonicalLayouts();
  SymbolLookup defaultLookup();
  MethodHandle downcallHandle(MemorySegment symbol, FunctionDescriptor descriptor, Option... options);
  MethodHandle downcallHandle(FunctionDescriptor descriptor, Option... options);
  MemorySegment upcallStub(MethodHandle target, FunctionDescriptor descriptor, Arena arena, Option... options);
}

final class DoppioOption implements Linker.Option {
  final int kind, value;
  DoppioOption(int kind, int value) { this.kind = kind; this.value = value; }
}
