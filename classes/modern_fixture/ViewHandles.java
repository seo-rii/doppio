package classes.modern_test;

import java.lang.invoke.*;
import java.nio.*;
import java.util.*;

public class ViewHandles {
  public static void main(String[] args) {
    for (Class<?> view : new Class<?>[]{short[].class,int[].class,float[].class,long[].class}) {
      VarHandle v = MethodHandles.byteArrayViewVarHandle(view,ByteOrder.LITTLE_ENDIAN);
      VarHandle b = MethodHandles.byteBufferViewVarHandle(view,ByteOrder.BIG_ENDIAN);
      System.out.println(view.getName() + "|" + modes(v) + "|" + modes(b));
    }
    VarHandle array = MethodHandles.byteArrayViewVarHandle(int[].class,ByteOrder.LITTLE_ENDIAN);
    byte[] bytes = new byte[8];
    array.set(bytes,1,0x10020304);
    System.out.println(Arrays.toString(bytes) + "|" + (int)array.get(bytes,1));
    VarHandle buffer = MethodHandles.byteBufferViewVarHandle(int[].class,ByteOrder.BIG_ENDIAN);
    ByteBuffer heap = ByteBuffer.wrap(bytes);
    System.out.println((int)buffer.get(heap,1) + "|" + heap.position());
    try { System.out.println((int)buffer.getVolatile(heap,0)); }
    catch (RuntimeException ex) { System.out.println(ex.getClass().getName()); }
    try { System.out.println((int)array.getVolatile(bytes,1)); }
    catch (RuntimeException ex) { System.out.println(ex.getClass().getName()); }
    try { System.out.println((int)array.get(bytes,5)); }
    catch (RuntimeException ex) { System.out.println(ex.getClass().getName()); }
    try { buffer.set(heap.asReadOnlyBuffer(),0,42); }
    catch (RuntimeException ex) { System.out.println(ex.getClass().getName()); }
    ByteBuffer direct = ByteBuffer.allocateDirect(16);
    buffer.setVolatile(direct,0,40);
    System.out.println(buffer.compareAndSet(direct,0,40,41) + "|" + (int)buffer.getAndAdd(direct,0,1) +
        "|" + direct.getInt(0));
  }

  static String modes(VarHandle v) {
    String s = "";
    for (VarHandle.AccessMode mode : VarHandle.AccessMode.values()) s += v.isAccessModeSupported(mode) ? "1" : "0";
    return s;
  }
}
