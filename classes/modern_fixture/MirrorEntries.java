package classes.modern_test;

import java.lang.invoke.VarHandle;
import java.lang.reflect.Modifier;
import java.util.Arrays;

public class MirrorEntries {
  static final class Inner {}

  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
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
  }
}
