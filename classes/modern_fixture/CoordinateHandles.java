package classes.modern_test;

import java.lang.invoke.*;
import java.util.*;

public class CoordinateHandles {
  public static int parse(String n) { return Integer.parseInt(n); }
  public static String format(int n) { return Integer.toString(n); }
  public static int index(int i, int j) { return i + j; }
  static MethodHandle handle(String name, Class<?> result, Class<?>... args) throws Exception {
    return MethodHandles.lookup().findStatic(CoordinateHandles.class,name,MethodType.methodType(result,args));
  }
  public static void main(String[] args) throws Throwable {
    int[] a = {7,2,19,5};
    VarHandle v = MethodHandles.arrayElementVarHandle(int[].class);
    VarHandle fixed = MethodHandles.insertCoordinates(v,0,(Object)a);
    System.out.println((int)fixed.getAndAdd(1,3) + "|" + a[1]);
    VarHandle ignored = MethodHandles.dropCoordinates(fixed,0,String.class);
    System.out.println(ignored.coordinateTypes() + "|" + (int)ignored.get("ignore",2));
    VarHandle switched = MethodHandles.permuteCoordinates(v,List.of(int.class,int[].class),1,0);
    System.out.println(switched.compareAndSet(2,a,19,20) + "|" + a[2]);
    MethodHandle parse = handle("parse",int.class,String.class);
    MethodHandle format = handle("format",String.class,int.class);
    VarHandle filtered = MethodHandles.filterCoordinates(v,1,parse);
    filtered.set(a,"0",11);
    System.out.println((int)filtered.get(a,"0"));
    VarHandle collected = MethodHandles.collectCoordinates(v,1,handle("index",int.class,int.class,int.class));
    System.out.println((int)collected.get(a,1,1));
    VarHandle strings = MethodHandles.filterValue(fixed,parse,format);
    System.out.println((String)strings.get(2) + "|" + strings.compareAndSet(2,"20","33") + "|" + a[2]);
    System.out.println(strings.withInvokeExactBehavior().hasInvokeExactBehavior() + "|" +
        strings.toMethodHandle(VarHandle.AccessMode.GET).type());
    System.out.println(Arrays.toString(a));
    try { MethodHandles.filterValue(v,format,parse); throw new AssertionError(); }
    catch (IllegalArgumentException ok) { System.out.println("bad filter"); }
  }
}
