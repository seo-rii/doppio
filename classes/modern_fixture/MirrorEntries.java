package classes.modern_test;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.VarHandle;
import java.lang.reflect.AccessFlag;
import java.lang.reflect.ClassFileFormatVersion;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Set;

public class MirrorEntries {
  static final class Inner {}

  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  private static void checkEntry(Method method, int modifiers, AccessFlag... flags) {
    check(method.getModifiers() == modifiers);
    check(method.accessFlags().equals(Set.of(flags)));
  }

  private static void checkMetadata() throws Throwable {
    Method host = Class.class.getDeclaredMethod("getNestHost");
    Method members = Class.class.getDeclaredMethod("getNestMembers");
    Method nestmate = Class.class.getDeclaredMethod("isNestmateOf", Class.class);
    Method threadId = Thread.class.getDeclaredMethod("threadId");
    checkEntry(host, Modifier.PUBLIC, AccessFlag.PUBLIC);
    checkEntry(members, Modifier.PUBLIC, AccessFlag.PUBLIC);
    checkEntry(nestmate, Modifier.PUBLIC, AccessFlag.PUBLIC);
    checkEntry(threadId, Modifier.PUBLIC | Modifier.FINAL, AccessFlag.PUBLIC, AccessFlag.FINAL);
    check(host.getGenericReturnType().getTypeName().equals("java.lang.Class<?>"));
    check(members.getGenericReturnType().getTypeName().equals("java.lang.Class<?>[]"));
    check(nestmate.getGenericParameterTypes()[0].getTypeName().equals("java.lang.Class<?>"));
    MethodHandles.Lookup lookup = MethodHandles.lookup();
    check((Class<?>)lookup.unreflect(host).invokeExact(Inner.class) == MirrorEntries.class);
    Thread thread = Thread.currentThread();
    check((long)lookup.unreflect(threadId).invokeExact(thread) == thread.threadId());
    System.out.println("metadata=flags|signatures|handles");

    Method primitive;
    try {
      primitive = Class.class.getDeclaredMethod("forPrimitiveName", String.class);
    } catch (NoSuchMethodException expected) {
      check(ClassFileFormatVersion.latest().major() == 65);
      System.out.println("primitive=absent");
      return;
    }
    check(ClassFileFormatVersion.latest().major() == 69);
    checkEntry(primitive, Modifier.PUBLIC | Modifier.STATIC, AccessFlag.PUBLIC, AccessFlag.STATIC);
    check(primitive.getGenericReturnType().getTypeName().equals("java.lang.Class<?>"));
    check((Class<?>)lookup.unreflect(primitive).invokeExact("long") == long.class);
    System.out.println("primitive=public|static|handle");
  }

  public static void main(String[] args) throws Throwable {
    check(Inner.class.getNestHost() == MirrorEntries.class);
    check(Inner.class.isNestmateOf(MirrorEntries.class));
    check(!Inner.class.isNestmateOf(int.class));
    check(Class.class.getMethod("getNestHost").invoke(Inner.class) == MirrorEntries.class);
    Class<?>[] members = (Class<?>[])Class.class.getMethod("getNestMembers").invoke(Inner.class);
    check(members.length == 2 && Arrays.asList(members).contains(Inner.class));
    check((Boolean)Class.class.getMethod("isNestmateOf", Class.class).invoke(Inner.class, MirrorEntries.class));
    check(int[].class.getNestHost() == int[].class && int.class.getNestMembers()[0] == int.class);
    System.out.println("nests=direct|reflect|array|primitive");
    Thread t = Thread.currentThread();
    long id = t.threadId();
    check(id > 0 && id == (Long)Thread.class.getMethod("threadId").invoke(t));
    check(Modifier.isFinal(Thread.class.getMethod("threadId").getModifiers()));
    System.out.println("thread=identity|final");
    VarHandle.fullFence();
    VarHandle.acquireFence();
    VarHandle.storeStoreFence();
    VarHandle.loadLoadFence();
    VarHandle.releaseFence();
    System.out.println("fence=full|acquire|store|load|release");
    checkMetadata();
  }
}
