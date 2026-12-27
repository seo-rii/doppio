package java.lang.foreign;

import java.lang.invoke.*;

public interface Linker {
  interface Option {}
  static Linker nativeLinker() { return DoppioLinker.INSTANCE; }
  java.util.Map<String, MemoryLayout> canonicalLayouts();
  SymbolLookup defaultLookup();
  MethodHandle downcallHandle(MemorySegment symbol, FunctionDescriptor descriptor, Option... options);
  MethodHandle downcallHandle(FunctionDescriptor descriptor, Option... options);
  MemorySegment upcallStub(MethodHandle target, FunctionDescriptor descriptor, Arena arena, Option... options);
}
