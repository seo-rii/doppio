package classes.modern_test;

import java.lang.foreign.*;
import java.lang.invoke.*;
import java.nio.*;
import java.util.*;
import static java.lang.foreign.ValueLayout.*;
import static java.lang.foreign.MemoryLayout.PathElement.*;

public class ForeignViews {
  static void check(boolean value) { if (!value) throw new AssertionError(); }
  static int add(int left, int right) { return left + right; }
  public static void main(String[] args) throws Throwable {
    byte[] bytes = {1,2,3,4,5};
    ByteBuffer heap = ByteBuffer.wrap(bytes,1,3);
    MemorySegment view = MemorySegment.ofBuffer(heap);
    check(view.byteSize() == 3 && view.heapBase().orElseThrow() == bytes);
    view.asByteBuffer().put(1,(byte)19);
    check(bytes[2] == 19 && heap.position() == 1 && view.asByteBuffer().order() == ByteOrder.BIG_ENDIAN);
    check(MemorySegment.ofBuffer(heap.asReadOnlyBuffer()).asByteBuffer().isReadOnly());
    int[] values = {11,22,33};
    MemorySegment ints = MemorySegment.ofBuffer(IntBuffer.wrap(values,1,2));
    ints.set(JAVA_INT,0,40);
    check(values[1] == 40 && ints.byteSize() == 8);
    ByteBuffer direct = ByteBuffer.allocateDirect(20);
    direct.position(4);
    MemorySegment other = MemorySegment.ofBuffer(direct);
    other.asByteBuffer().putInt(0,123);
    check(direct.getInt(4) == 123 && other.byteSize() == 16);
    System.out.println("buffer views share storage");
    ByteBuffer buffer;
    long[] cleaned = {0};
    try (Arena arena = Arena.ofConfined()) {
      MemorySegment nativeData = arena.allocate(32,8);
      buffer = nativeData.asByteBuffer();
      buffer.order(ByteOrder.nativeOrder()).putInt(0,42);
      check(buffer.isDirect() && nativeData.get(JAVA_INT,0) == 42);
      check(MemorySegment.ofBuffer(buffer).address() == nativeData.address());
      buffer.position(4);
      buffer.asIntBuffer().put(0,77);
      check(nativeData.get(JAVA_INT,4) == 77);
      MemorySegment alias = nativeData.reinterpret(8,arena,s -> cleaned[0] = s.byteSize());
      check(alias.byteSize() == 8 && alias.get(JAVA_INT,0) == 42);
      check(alias.reinterpret(4).byteSize() == 4 && alias.reinterpret(arena,null).scope() == arena.scope());
      AddressLayout pointer = ADDRESS.withTargetLayout(JAVA_INT);
      MemorySegment cell = arena.allocate(pointer);
      cell.set(pointer,0,nativeData);
      VarHandle through = pointer.varHandle(dereferenceElement());
      check((int)through.get(cell,0L) == 42);
      through.set(cell,0L,43);
      check(nativeData.get(JAVA_INT,0) == 43);
      System.out.println("native slices and typed dereference");
      Linker linker = Linker.nativeLinker();
      MethodHandle add = MethodHandles.lookup().findStatic(ForeignViews.class,"add",
          MethodType.methodType(int.class,int.class,int.class));
      FunctionDescriptor desc = FunctionDescriptor.of(JAVA_INT,JAVA_INT,JAVA_INT);
      MemorySegment stub = linker.upcallStub(add,desc,arena);
      StructLayout layout = Linker.Option.captureStateLayout();
      check(layout.byteOffset(groupElement("errno")) >= 0);
      MethodHandle call = linker.downcallHandle(stub,desc,Linker.Option.captureCallState("errno"));
      check((int)call.invokeExact(arena.allocate(layout),39,3) == 42);
      check(linker.downcallHandle(desc,Linker.Option.critical(false)).type().parameterCount() == 3);
      check(linker.downcallHandle(desc,Linker.Option.firstVariadicArg(1)).type().parameterCount() == 3);
      check(SymbolLookup.loaderLookup().find("missing_doppio_symbol").isEmpty());
      try { SymbolLookup.libraryLookup("missing_doppio_library",arena); throw new AssertionError(); }
      catch (IllegalArgumentException expected) {}
      System.out.println("linker options and missing symbols");
    }
    check(cleaned[0] == 8);
    try { buffer.get(0); throw new AssertionError(); }
    catch (IllegalStateException expected) { System.out.println("cleanup and lifetime"); }
  }
}
