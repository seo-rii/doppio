package classes.modern_test;

import java.lang.reflect.*;
import java.util.*;
import static java.lang.reflect.AccessFlag.*;

public class ReflectedFlags {
  private static final class Secret {}
  private final class Inner {}
  static final class Example implements Comparable<Example> {
    public int compareTo(Example other) { return 0; }
  }
  protected transient volatile int shared;

  private static synchronized void method(String... values) {}

  public ReflectedFlags(String... values) {}

  static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  static void match(Set<AccessFlag> flags, AccessFlag... expected) {
    if (!flags.equals(new HashSet<>(Arrays.asList(expected)))) throw new AssertionError(flags);
    try { flags.add(ENUM); throw new AssertionError(); }
    catch (UnsupportedOperationException expectedFailure) {}
  }

  public static void main(String[] args) throws Exception {
    match(ReflectedFlags.class.accessFlags(), PUBLIC, SUPER);
    match(Secret.class.accessFlags(), PRIVATE, STATIC, FINAL);
    match(int.class.accessFlags(), PUBLIC, FINAL, ABSTRACT);
    match(int[][].class.accessFlags(), PUBLIC, FINAL, ABSTRACT);
    match(Secret[][].class.accessFlags(), PRIVATE, FINAL, ABSTRACT);
    check(Secret[][].class.getModifiers() == (Modifier.PRIVATE | Modifier.FINAL | Modifier.ABSTRACT));
    class Local {}
    match(Local.class.accessFlags());
    match(new Object() {}.getClass().accessFlags());
    System.out.println("class|inner|primitive|array|local|anonymous");

    for (Class<?> owner : new Class<?>[] {java.lang.constant.DynamicCallSiteDesc.class,
        java.lang.module.ModuleDescriptor.class, java.lang.runtime.ObjectMethods.class,
        java.lang.runtime.SwitchBootstraps.class, java.security.DrbgParameters.class}) {
      check(owner.accessFlags().contains(FINAL) == Modifier.isFinal(owner.getModifiers()));
      check(owner.getConstructors().length == 0);
      System.out.println(owner.getSimpleName() + "=" + owner.accessFlags());
    }

    Member field = ReflectedFlags.class.getDeclaredField("shared");
    match(field.accessFlags(), PROTECTED, VOLATILE, TRANSIENT);
    Method method = ReflectedFlags.class.getDeclaredMethod("method", String[].class);
    match(method.accessFlags(), PRIVATE, STATIC, SYNCHRONIZED, VARARGS);
    match(method.getParameters()[0].accessFlags());
    Constructor<?> ctor = ReflectedFlags.class.getConstructor(String[].class);
    match(ctor.accessFlags(), PUBLIC, VARARGS);
    Method bridge = Example.class.getDeclaredMethod("compareTo", Object.class);
    match(bridge.accessFlags(), PUBLIC, BRIDGE, SYNTHETIC);
    System.out.println("volatile|transient|varargs|synchronized|bridge|synthetic");
    System.out.println("parameter=" + Inner.class.getDeclaredConstructors()[0].getParameters()[0].accessFlags());

    Member custom = new Member() {
      public Class<?> getDeclaringClass() { return ReflectedFlags.class; }
      public String getName() { return "custom"; }
      public int getModifiers() { return Modifier.PUBLIC; }
      public boolean isSynthetic() { return false; }
    };
    try { custom.accessFlags(); throw new AssertionError(); }
    catch (UnsupportedOperationException expected) {}
    for (Class<?> owner : new Class<?>[]{Class.class, Member.class, Executable.class, Field.class, Parameter.class}) {
      Method entry = owner.getDeclaredMethod("accessFlags");
      check(entry.isDefault() == (owner == Member.class));
      ParameterizedType type = (ParameterizedType)entry.getGenericReturnType();
      check(type.getRawType() == Set.class && type.getActualTypeArguments()[0] == AccessFlag.class);
    }
    System.out.println("member-default|generic|immutable");
  }
}
