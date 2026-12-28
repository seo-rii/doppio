package classes.modern_test;

import java.lang.foreign.*;
import java.lang.invoke.*;
import java.nio.ByteOrder;
import java.util.List;
import static java.lang.foreign.MemoryLayout.PathElement.*;

public class LayoutAccess {
  private static void check(boolean b) { if (!b) throw new AssertionError(); }
  public static void main(String[] args) throws Throwable {
    MemoryLayout row = MemoryLayout.structLayout(ValueLayout.JAVA_INT.withName("id"),
        MemoryLayout.sequenceLayout(3, ValueLayout.JAVA_INT).withName("values"));
    VarHandle field = row.varHandle(groupElement("values"), sequenceElement());
    VarHandle table = row.arrayElementVarHandle(groupElement("values"), sequenceElement());
    check(field.coordinateTypes().equals(List.of(MemorySegment.class, long.class, long.class)));
    check(table.coordinateTypes().size() == 4 && table.varType() == int.class);
    check(!table.describeConstable().isPresent());
    try { row.varHandle(); throw new AssertionError(); } catch (IllegalArgumentException expected) {}
    System.out.println("paths=struct|sequence|array|coordinates");
    MemorySegment data;
    try (Arena arena = Arena.ofConfined()) {
      data = arena.allocate(32, 8);
      table.set(data, 0L, 1L, 2L, 123);
      check((int)field.get(data, 16L, 2L) == 123);
      check((int)field.getAndAdd(data, 16L, 2L, 5) == 123);
      check(field.compareAndSet(data, 16L, 2L, 128, -2));
      check(data.get(ValueLayout.JAVA_INT, 28) == -2);
      check((int)field.getAndBitwiseXor(data, 16L, 2L, -1) == -2);
      check((int)field.withInvokeExactBehavior().get(data, 16L, 2L) == 1);
      System.out.println("access=live|exchange|bitwise|exact");
      MethodHandle get = field.toMethodHandle(VarHandle.AccessMode.GET);
      check((int)get.invokeExact(data, 16L, 2L) == 1);
      try { field.set(data.asReadOnly(), 0L, 0L, 1); throw new AssertionError(); }
      catch (IllegalArgumentException expected) {}
      try { field.get(data, 0L, 3L); throw new AssertionError(); }
      catch (IndexOutOfBoundsException expected) {}
      try { field.get(data, 24L, 0L); throw new AssertionError(); }
      catch (IndexOutOfBoundsException expected) {}
      System.out.println("checks=handle|read-only|sequence|root");
      VarHandle unaligned = ValueLayout.JAVA_INT_UNALIGNED.withOrder(ByteOrder.BIG_ENDIAN).varHandle();
      unaligned.set(data, 1L, 0x11223344);
      check(data.get(ValueLayout.JAVA_BYTE, 1L) == 0x11);
      check((int)unaligned.get(data, 1L) == 0x11223344);
      check(!unaligned.isAccessModeSupported(VarHandle.AccessMode.COMPARE_AND_SET));
      VarHandle number = ValueLayout.JAVA_DOUBLE.varHandle();
      number.set(data, 8L, -0.0);
      check(!number.compareAndSet(data, 8L, 0.0, 9.0));
      check(number.compareAndSet(data, 8L, -0.0, 9.0));
      check((double)number.get(data, 8L) == 9.0);
      System.out.println("layouts=unaligned|order|signed-zero");
    }
    try { field.get(data, 0L, 0L); throw new AssertionError(); }
    catch (IllegalStateException expected) {}
    System.out.println("lifetime=closed");
  }
}
