package classes.modern_test;

import java.lang.foreign.*;
import java.lang.invoke.*;
import java.nio.ByteOrder;
import java.util.Arrays;
import static java.lang.foreign.ValueLayout.*;
import static java.lang.foreign.MemoryLayout.PathElement.*;

public final class ForeignProbe {
  static void check(boolean passed) { if (!passed) throw new AssertionError(); }
  static void fails(Class<? extends Throwable> type, Runnable action) {
    try { action.run(); }
    catch (Throwable e) { if (type.isInstance(e)) return; throw new AssertionError(e); }
    throw new AssertionError(type);
  }
  static int closeDuringCall(Arena arena) {
    try { arena.close(); return 0; }
    catch (IllegalStateException busy) { return 1; }
    catch (Throwable other) { return -1; }
  }
  static int plusTwo(int value) { return value + 2; }
  static long mix(long base, double scaled, int offset, float fractional) {
    return base + (long)(scaled * 4) + offset + (long)(fractional * 8);
  }
  static int effects;
  static void notice() { effects++; }
  static double difference(double first, double second) { return first - second; }
  static short narrow(byte b, char c, short s, boolean add) { return (short)(b + c + (add ? s : -s)); }

  static void typedCalls(Linker linker) throws Throwable {
    var symbols = linker.defaultLookup();
    check(linker.canonicalLayouts().get("int").equals(JAVA_INT));
    check(linker.canonicalLayouts().get("jdouble").equals(JAVA_DOUBLE));
    var longType = FunctionDescriptor.of(JAVA_LONG, JAVA_LONG);
    var absolute = linker.downcallHandle(longType);
    check(absolute.type().equals(MethodType.methodType(long.class, MemorySegment.class, long.class)));
    long wide = 0x123456781234567L;
    for (String name : new String[]{"llabs", "labs"}) {
      MemorySegment address = symbols.find(name).orElseThrow();
      check((long)absolute.invokeExact(address, -wide) == wide);
      check((long)absolute.invokeExact(address, wide) == wide);
    }
    String[] math = {"fabs", "ceil", "floor", "trunc", "sqrt"};
    double[] inputs = {-1.25, -1.25, -1.25, -1.25, 12.25};
    double[] expected = {1.25, -1.0, -2.0, -1.0, 3.5};
    for (int i = 0; i < math.length; i++) {
      MethodHandle d = linker.downcallHandle(symbols.find(math[i]).orElseThrow(),
          FunctionDescriptor.of(JAVA_DOUBLE, JAVA_DOUBLE));
      MethodHandle f = linker.downcallHandle(symbols.find(math[i] + "f").orElseThrow(),
          FunctionDescriptor.of(JAVA_FLOAT, JAVA_FLOAT));
      check((double)d.invokeExact(inputs[i]) == expected[i]);
      check((float)f.invokeExact((float)inputs[i]) == (float)expected[i]);
    }
    var two = FunctionDescriptor.of(JAVA_DOUBLE, JAVA_DOUBLE, JAVA_DOUBLE);
    var sign = linker.downcallHandle(symbols.find("copysign").orElseThrow(), two);
    check(Double.doubleToRawLongBits((double)sign.invokeExact(0.0, -1.0)) == Long.MIN_VALUE);
    var signf = linker.downcallHandle(symbols.find("copysignf").orElseThrow(),
        FunctionDescriptor.of(JAVA_FLOAT, JAVA_FLOAT, JAVA_FLOAT));
    check((float)signf.invokeExact(17.5f, -0.0f) == -17.5f);

    var lookup = MethodHandles.lookup();
    MethodHandle mixed;
    try (Arena arena = Arena.ofConfined()) {
      var mix = FunctionDescriptor.of(JAVA_LONG, JAVA_LONG, JAVA_DOUBLE, JAVA_INT, JAVA_FLOAT);
      var stub = linker.upcallStub(lookup.findStatic(ForeignProbe.class, "mix", mix.toMethodType()), mix, arena);
      mixed = linker.downcallHandle(stub, mix);
      check((long)mixed.invokeExact(wide, 2.5, -20, 0.25f) == wide - 8);
      var sub = linker.upcallStub(lookup.findStatic(ForeignProbe.class, "difference", two.toMethodType()), two, arena);
      var diff = linker.downcallHandle(two);
      check((double)diff.invokeExact(sub, 0.75, -1.5) == 2.25);
      var tiny = FunctionDescriptor.of(JAVA_SHORT, JAVA_BYTE, JAVA_CHAR, JAVA_SHORT, JAVA_BOOLEAN);
      var narrow = linker.downcallHandle(linker.upcallStub(
          lookup.findStatic(ForeignProbe.class, "narrow", tiny.toMethodType()), tiny, arena), tiny);
      check((short)narrow.invokeExact((byte)-3, 'A', (short)-7, true) == 55);
      check((short)narrow.invokeExact((byte)-3, 'A', (short)-7, false) == 69);
      var notify = FunctionDescriptor.ofVoid();
      var counter = linker.downcallHandle(linker.upcallStub(
          lookup.findStatic(ForeignProbe.class, "notice", notify.toMethodType()), notify, arena), notify);
      counter.invokeExact();
      counter.invokeExact();
      check(effects == 2);
    }
    try {
      long unexpected = (long)mixed.invokeExact(123L, 1.0, 2, 0.5f);
      throw new AssertionError(unexpected);
    } catch (IllegalStateException closed) { }
    System.out.println("scalar calls: i32 i64 f32 f64 signed-zero mixed narrow void unbound closed");
  }

  static void arrays() {
    int[] data = {11,22,33,44};
    MemorySegment s = MemorySegment.ofArray(data);
    MemorySegment again = MemorySegment.ofArray(data);
    check(s.heapBase().orElseThrow() == data && !s.isNative());
    check(s.equals(s.asReadOnly()) && s.hashCode() == s.asSlice(0, 4).hashCode());
    check(s.maxByteAlignment() == 4 && s.asSlice(2).maxByteAlignment() == 2);
    check(s.address() == 0 && s.asSlice(4).address() == 4);
    check(!s.equals(MemorySegment.ofArray(data.clone())));
    check(s.asOverlappingSlice(MemorySegment.ofArray(data.clone())).isEmpty());
    check(s.asSlice(4).asOverlappingSlice(again.asSlice(0, 8)).orElseThrow().byteSize() == 4);
    check(s.asSlice(4, 0).asOverlappingSlice(again).orElseThrow().byteSize() == 0);
    check(s.asSlice(0, 0).asOverlappingSlice(again).isEmpty());
    check(s.asSlice(0, JAVA_INT).byteSize() == 4);
    check(s.asSlice(8, 8, 4).byteSize() == 8);
    fails(IllegalArgumentException.class, () -> s.asSlice(4, 4, 8));
    fails(IllegalArgumentException.class, () -> s.asSlice(0, 1, 3));
    check(s.mismatch(again) == -1 && s.mismatch(again.asSlice(0, 3)) == 3);
    check(MemorySegment.mismatch(s, 1, 4, again, 1, 4) == -1);
    check(!s.isMapped());
    fails(UnsupportedOperationException.class, s::force);
    data[1] = -22;
    check(s.getAtIndex(JAVA_INT, 1) == -22);
    s.asSlice(8).set(JAVA_INT, 0, 333);
    check(data[2] == 333);
    MemorySegment.copy(s, JAVA_INT, 0, again, JAVA_INT, 4, 3);
    check(Arrays.equals(data, new int[]{11,11,-22,333}));
    check(s.elements(JAVA_INT).mapToInt(v -> v.get(JAVA_INT, 0)).sum() == 333);
    check(s.spliterator(JAVA_INT).getExactSizeIfKnown() == 4);
    fails(IllegalArgumentException.class, () -> s.asSlice(1).elements(JAVA_INT));
    fails(IllegalStateException.class, () -> s.asSlice(0, 3).toArray(JAVA_INT));
    fails(IllegalArgumentException.class, () -> MemorySegment.copy(s, JAVA_INT, 0, new long[2], 0, 1));
    fails(IndexOutOfBoundsException.class, () -> MemorySegment.copy(s, JAVA_INT, 0, s, JAVA_INT, 0, Long.MAX_VALUE));
    fails(IllegalArgumentException.class, () -> MemorySegment.copy(s, JAVA_INT, 0, s, JAVA_LONG, 0, 1));
    fails(IllegalArgumentException.class, () -> MemorySegment.copy(data, 0, s.asReadOnly(), JAVA_INT, 0, 1));
    char[] chars = {'a', '한'};
    short[] shorts = {Short.MIN_VALUE, -123};
    long[] longs = {0x0123456789abcdefL, Long.MIN_VALUE};
    double[] doubles = {Double.NEGATIVE_INFINITY, -0.0, 0.125};
    float[] floats = {-0.0f, 1.625f, Float.MAX_VALUE};
    check(Arrays.equals(chars, MemorySegment.ofArray(chars).toArray(JAVA_CHAR)));
    check(Arrays.equals(shorts, MemorySegment.ofArray(shorts).toArray(JAVA_SHORT)));
    check(Arrays.equals(longs, MemorySegment.ofArray(longs).toArray(JAVA_LONG)));
    check(Arrays.equals(doubles, MemorySegment.ofArray(doubles).toArray(JAVA_DOUBLE)));
    check(Arrays.equals(floats, MemorySegment.ofArray(floats).toArray(JAVA_FLOAT)));
    double[] finite = {Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY};
    MemorySegment dest = MemorySegment.ofArray(finite);
    dest.set(JAVA_LONG, 0, 0x3ff0000000001234L);
    MemorySegment.copy(new long[]{0x4000000000004321L}, 0, dest, JAVA_LONG, 8, 1);
    check(Double.doubleToRawLongBits(finite[0]) == 0x3ff0000000001234L);
    check(Double.doubleToRawLongBits(finite[1]) == 0x4000000000004321L);
    try (Arena arena = Arena.ofConfined()) {
      MemorySegment bytes = arena.allocate(32, 8);
      var reversed = JAVA_LONG.withOrder(ByteOrder.nativeOrder() == ByteOrder.BIG_ENDIAN
          ? ByteOrder.LITTLE_ENDIAN : ByteOrder.BIG_ENDIAN);
      MemorySegment.copy(longs, 0, bytes, reversed, 8, 2);
      check(bytes.get(JAVA_LONG, 8) == Long.reverseBytes(longs[0]));
      long[] out = new long[3];
      MemorySegment.copy(bytes, reversed, 8, out, 1, 2);
      check(Arrays.equals(out, new long[]{0, longs[0], longs[1]}));
      check(Arrays.equals(bytes.asSlice(8, 16).toArray(reversed), longs));
      check(s.asOverlappingSlice(bytes).isEmpty());
      check(s.mismatch(bytes) == 0);
    }
    System.out.println("arrays: live heap alignment overlap equality mismatch streams endian copies");
  }

  static void paths() throws Throwable {
    var pair = MemoryLayout.structLayout(JAVA_INT.withName("a"), JAVA_INT.withName("b"));
    var grid = MemoryLayout.sequenceLayout(2, MemoryLayout.sequenceLayout(4, pair));
    check(grid.flatten().equals(MemoryLayout.sequenceLayout(8, pair)));
    long[] shape = {2, -1};
    check(grid.reshape(shape).equals(grid) && shape[1] == 4);
    check(grid.reshape(-1, 2).elementCount() == 4);
    fails(IllegalArgumentException.class, () -> grid.reshape(-1, -1));
    fails(IllegalArgumentException.class, () -> grid.reshape(3, -1));
    fails(IllegalArgumentException.class, () -> grid.reshape(8, 0));
    var reverse = sequenceElement(3, -2);
    var field = groupElement("b");
    var at = grid.byteOffsetHandle(sequenceElement(), reverse, field);
    var slice = grid.sliceHandle(sequenceElement(), reverse, field);
    check((long)at.invokeExact(10L, 1L, 1L) == 54);
    check((long)at.invokeExact(0L, 0L, 0L) == 28);
    check((long)pair.scaleHandle().invokeExact(2L, 4L) == 34);
    check((long)pair.byteOffsetHandle(field).invokeExact(-3L) == 1);
    fails(IllegalArgumentException.class, () -> sequenceElement(3, 0));
    fails(IllegalArgumentException.class, () -> grid.byteOffsetHandle(sequenceElement(2, 1)));
    fails(IllegalArgumentException.class, () -> grid.select(sequenceElement(0)));
    fails(IllegalArgumentException.class, () -> grid.byteOffset(sequenceElement()));
    try {
      long unexpected = (long)at.invokeExact(0L, 0L, 2L);
      throw new AssertionError(unexpected);
    } catch (IndexOutOfBoundsException expected) { }
    try (Arena arena = Arena.ofConfined()) {
      MemorySegment block = arena.allocate(grid);
      MemorySegment part = (MemorySegment)slice.invokeExact(block, 0L, 1L, 1L);
      part.set(JAVA_INT, 0, 77);
      check(part.byteSize() == 4 && block.get(JAVA_INT, 44) == 77);
      try {
        MemorySegment unexpected = (MemorySegment)slice.invokeExact(block.asSlice(0, 60), 0L, 0L, 0L);
        throw new AssertionError(unexpected);
      } catch (IndexOutOfBoundsException expected) { }
      SegmentAllocator chunks = SegmentAllocator.slicingAllocator(block.asSlice(1));
      check(chunks.allocate(2, 4).address() - block.address() == 4);
      fails(IndexOutOfBoundsException.class, () -> chunks.allocate(60));
      check(chunks.allocate(58).address() - block.address() == 6);
      var prefix = SegmentAllocator.prefixAllocator(block);
      check(prefix.allocate(1).equals(prefix.allocate(4)));
      fails(IllegalArgumentException.class, () -> SegmentAllocator.prefixAllocator(block.asSlice(1)).allocate(2, 4));
    }
    System.out.println("paths: reshape scale offset reverse slice bounds allocators");
  }

  static void addresses() {
    check(ADDRESS.carrier() == MemorySegment.class && ADDRESS.byteSize() == 8);
    check(ADDRESS.equals(Linker.nativeLinker().canonicalLayouts().get("void*")));
    check(MemorySegment.NULL.equals(MemorySegment.ofAddress(0)));
    try (Arena arena = Arena.ofConfined()) {
      MemorySegment value = arena.allocateFrom(JAVA_LONG, 0x0023456789abcdefL);
      MemorySegment ptr = arena.allocateFrom(ADDRESS, value);
      MemorySegment opaque = ptr.get(ADDRESS, 0);
      check(opaque.equals(value) && opaque.byteSize() == 0 && opaque.isNative());
      var typed = ADDRESS.withTargetLayout(JAVA_LONG).withName("result");
      check(typed.targetLayout().orElseThrow().equals(JAVA_LONG));
      check(typed.withoutName().withoutTargetLayout().equals(ADDRESS));
      ptr.get(typed, 0).set(JAVA_LONG, 0, -37);
      check(value.get(JAVA_LONG, 0) == -37);
      var table = arena.allocate(ADDRESS, 4);
      var other = arena.allocateFrom(JAVA_LONG, 43);
      table.asSlice(8, 8).copyFrom(ptr);
      table.set(ADDRESS, 16, other);
      MemorySegment.copy(table, 8, table, 16, 16);
      check(table.get(typed, 16).get(JAVA_LONG, 0) == -37);
      check(table.get(typed, 24).get(JAVA_LONG, 0) == 43);
      MemorySegment.copy(table, ADDRESS, 16, table, ADDRESS, 0, 2);
      table.get(typed, 0).set(JAVA_LONG, 0, 19);
      check(value.get(JAVA_LONG, 0) == 19 && table.get(typed, 8).address() == other.address());
      value.set(JAVA_LONG, 0, -37);
      var words = arena.allocate(ADDRESS, 2);
      words.setAtIndex(ADDRESS, 0, MemorySegment.NULL);
      words.setAtIndex(ADDRESS, 1, MemorySegment.ofAddress(0x0123456789abcdefL));
      check(words.getAtIndex(ADDRESS, 0).address() == 0);
      check(words.getAtIndex(ADDRESS, 1).address() == 0x0123456789abcdefL);
      fails(IllegalArgumentException.class, () -> ptr.set(ADDRESS, 0, MemorySegment.ofArray(new int[1])));
      check(arena.allocateFrom(JAVA_LONG, value, JAVA_LONG, 0, 1).get(JAVA_LONG, 0) == -37);
      for (String name : new String[]{"UTF-8", "UTF-16LE", "UTF-16BE", "UTF-16", "UTF-32LE", "UTF-32BE"}) {
        var charset = java.nio.charset.Charset.forName(name);
        String text = "한글🚲";
        MemorySegment str = arena.allocateFrom(text, charset);
        check(str.getString(0, charset).equals(text));
        fails(IndexOutOfBoundsException.class, () -> str.asSlice(0, str.byteSize() - 1).getString(0, charset));
        var odd = arena.allocate(64);
        odd.setString(1, text, charset);
        check(odd.getString(1, charset).equals(text));
      }
    }
    System.out.println("addresses: opaque typed target null heap-denial copy utf8 utf16 utf32");
  }

  public static void main(String[] args) throws Throwable {
    MemorySegment expired;
    try (Arena arena = Arena.ofConfined()) {
      var layout = MemoryLayout.sequenceLayout(4, JAVA_LONG).withName("words");
      check(layout.byteSize() == 32 && layout.byteAlignment() == 8 && layout.name().get().equals("words"));
      var integer = JAVA_INT.withName("number");
      var overlay = MemoryLayout.unionLayout(integer, JAVA_SHORT).withName("value");
      var record = MemoryLayout.structLayout(JAVA_BYTE, MemoryLayout.paddingLayout(3), overlay);
      check(record.byteAlignment() == 4 && record.byteSize() == 8 && overlay.byteSize() == 4);
      check(record.byteOffset(groupElement("value"), groupElement(1)) == 4);
      check(record.select(groupElement(2), groupElement("number")).equals(integer));
      var records = MemoryLayout.sequenceLayout(3, record);
      check(records.byteOffset(sequenceElement(2), groupElement("value")) == 20);
      check(records.select(sequenceElement(), groupElement(2)).equals(overlay));
      check(record.withName("packet").withoutName().equals(record));
      fails(IllegalArgumentException.class, () -> MemoryLayout.structLayout(JAVA_BYTE, JAVA_INT));
      fails(IllegalArgumentException.class, () -> MemoryLayout.paddingLayout(0));
      fails(IllegalArgumentException.class, () -> record.select(groupElement("missing")));
      fails(IllegalArgumentException.class, () -> records.byteOffset(sequenceElement(3)));
      fails(IllegalArgumentException.class, () -> records.byteOffset(sequenceElement()));
      fails(IllegalArgumentException.class, () -> records.select(sequenceElement(1)));
      fails(UnsupportedOperationException.class, () -> record.memberLayouts().clear());
      var packets = arena.allocate(records);
      packets.set(JAVA_INT, records.byteOffset(sequenceElement(2), groupElement(2)), -1);
      check(packets.get(JAVA_SHORT, 20) == (short)-1);
      MemorySegment memory = arena.allocate(layout);
      check(memory.scope().isAlive() && memory.isNative() && memory.address() % 8 == 0);
      check(memory.get(JAVA_LONG, 0) == 0);
      memory.set(JAVA_INT.withOrder(ByteOrder.BIG_ENDIAN), 0, 0x12345678);
      check(memory.get(JAVA_INT.withOrder(ByteOrder.LITTLE_ENDIAN), 0) == 0x78563412);
      memory.set(JAVA_FLOAT, 4, -0.25f);
      check(memory.get(JAVA_FLOAT, 4) == -0.25f);
      memory.setAtIndex(JAVA_LONG, 1, -0x123456789abcdefL);
      check(memory.getAtIndex(JAVA_LONG, 1) == -0x123456789abcdefL);
      memory.set(JAVA_DOUBLE, 16, Math.PI);
      check(memory.get(JAVA_DOUBLE, 16) == Math.PI);
      expired = memory.asSlice(24, 8);
      expired.set(JAVA_SHORT, 0, (short)-42);
      expired.set(JAVA_CHAR, 2, '한');
      expired.set(JAVA_BOOLEAN, 4, true);
      check(memory.get(JAVA_SHORT, 24) == -42 && memory.get(JAVA_CHAR, 26) == '한' && memory.get(JAVA_BOOLEAN, 28));
      check(arena.allocateFrom("Café 한글").getString(0).equals("Café 한글"));
      fails(IllegalArgumentException.class, () -> memory.get(JAVA_INT, 1));
      fails(IndexOutOfBoundsException.class, () -> memory.get(JAVA_INT, 32));
      fails(IndexOutOfBoundsException.class, () -> memory.asSlice(1, Long.MAX_VALUE));
      fails(IllegalArgumentException.class, () -> memory.asReadOnly().fill((byte)1));
      fails(IllegalArgumentException.class, () -> arena.allocate(4, 3));
      byte[] bytes = {1,2,3,4,5};
      MemorySegment heap = MemorySegment.ofArray(bytes);
      MemorySegment.copy(heap, 0, heap, 1, 4);
      check(Arrays.equals(bytes, new byte[]{1,1,2,3,4}));
      check(Arrays.equals(memory.asSlice(0, 5).copyFrom(heap).toArray(JAVA_BYTE), bytes));
      try (Arena shared = Arena.ofShared()) {
        MemorySegment other = shared.allocateFrom(JAVA_INT, 7);
        Thread worker = new Thread(() -> {
          fails(WrongThreadException.class, () -> memory.get(JAVA_BYTE, 0));
          other.set(JAVA_INT, 0, 11);
        });
        check(!memory.isAccessibleBy(worker) && other.isAccessibleBy(worker));
        worker.start();
        worker.join();
        check(other.get(JAVA_INT, 0) == 11);
      }
    }
    check(!expired.scope().isAlive());
    fails(IllegalStateException.class, () -> expired.get(JAVA_BYTE, 0));
    System.out.println("memory: layouts scalars endian slice overlap utf8 bounds alignment readonly owner shared expired");
    Linker linker = Linker.nativeLinker();
    var descriptor = FunctionDescriptor.of(JAVA_INT, JAVA_INT);
    check(linker.defaultLookup().find("doppio_absent_function").isEmpty());
    var abs = linker.downcallHandle(linker.defaultLookup().find("abs").orElseThrow(), descriptor);
    check((int)abs.invokeExact(-23) == 23 && (int)abs.invokeExact(7) == 7);
    try (Arena arena = Arena.ofConfined()) {
      MethodHandle target = MethodHandles.lookup().findStatic(ForeignProbe.class, "plusTwo", descriptor.toMethodType());
      MemorySegment stub = linker.upcallStub(target, descriptor, arena);
      var callback = linker.downcallHandle(stub, descriptor);
      check((int)callback.invokeExact(40) == 42);
      var guarded = MethodHandles.lookup().findStatic(ForeignProbe.class, "closeDuringCall",
          MethodType.methodType(int.class, Arena.class)).bindTo(arena);
      var guardType = FunctionDescriptor.of(JAVA_INT);
      var guard = linker.downcallHandle(linker.upcallStub(guarded, guardType, arena), guardType);
      check((int)guard.invokeExact() == 1 && arena.scope().isAlive());
    }
    System.out.println("linker: int(int) downcall upcall absent");
    typedCalls(linker);
    arrays();
    paths();
    addresses();
  }
}
