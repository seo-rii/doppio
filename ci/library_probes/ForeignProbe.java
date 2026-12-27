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
    }
    System.out.println("linker: int(int) downcall upcall absent");
    typedCalls(linker);
  }
}
