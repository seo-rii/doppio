package classes.modern_test;

import java.lang.Enum.EnumDesc;
import java.lang.constant.ClassDesc;
import java.lang.constant.Constable;
import java.lang.constant.ConstantDesc;
import java.lang.constant.ConstantDescs;
import java.lang.constant.DynamicConstantDesc;
import java.lang.invoke.MethodHandles;
import java.lang.reflect.Modifier;
import java.util.Optional;
import java.util.concurrent.TimeUnit;

public final class ValueDescriptors {
  public enum Route {
    LOCAL {
      @Override public String toString() { return "local path"; }
    }, REMOTE
  }

  private static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    MethodHandles.Lookup lookup = MethodHandles.lookup();
    check(Route.LOCAL.getClass() != Route.class);
    EnumDesc<Route> route = Route.LOCAL.describeConstable().orElseThrow();
    check(route.constantName().equals("LOCAL"));
    check(route.constantType().equals(Route.class.describeConstable().orElseThrow()));
    check(route.equals(EnumDesc.of(ClassDesc.of(Route.class.getName()), "LOCAL")));
    check(route.toString().equals("EnumDesc[ValueDescriptors$Route.LOCAL]"));
    check(route.bootstrapMethod().equals(ConstantDescs.BSM_ENUM_CONSTANT));
    check(route.bootstrapArgs().length == 0);
    check(route.resolveConstantDesc(lookup) == Route.LOCAL);
    System.out.println("enum|owner|name|canonical|typed");

    check(EnumDesc.class.getDeclaringClass() == Enum.class);
    check(EnumDesc.class.getEnclosingClass() == Enum.class);
    check(EnumDesc.class.getSimpleName().equals("EnumDesc"));
    check(Modifier.isStatic(EnumDesc.class.getModifiers()));
    check(Modifier.isPublic(EnumDesc.class.getModifiers()));
    check(Modifier.isFinal(EnumDesc.class.getModifiers()));
    check(Modifier.isFinal(Enum.class.getMethod("describeConstable").getModifiers()));
    check(Constable.class.isAssignableFrom(Enum.class));
    System.out.println("type|nested|static|final|constable");

    for (Enum<?> sample : new Enum<?>[]{TimeUnit.DAYS, Route.LOCAL, Route.REMOTE, Thread.State.RUNNABLE}) {
      Constable value = sample;
      ConstantDesc desc = value.describeConstable().orElseThrow();
      check(desc instanceof EnumDesc);
      check(desc.resolveConstantDesc(lookup) == sample);
    }
    try {
      EnumDesc.of(route.constantType(), "UNKNOWN").resolveConstantDesc(lookup);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    System.out.println("enum|interface|resolve|missing");

    for (Constable sample : new Constable[]{new String("constant"), 45678, 987654321L,
        Float.NaN, -0.0d, Double.POSITIVE_INFINITY}) {
      ConstantDesc desc = sample.describeConstable().orElseThrow();
      check(desc == sample && desc.resolveConstantDesc(lookup) == sample);
    }
    Optional<Integer> number = Integer.valueOf(77).describeConstable();
    Optional<String> string = "test".describeConstable();
    check(number.get() == 77 && string.get().equals("test"));
    System.out.println("direct|constant-pool|identity");

    Constable[] narrow = {(byte)-128, (short)-32768, Character.MAX_VALUE};
    ClassDesc[] types = {ConstantDescs.CD_byte, ConstantDescs.CD_short, ConstantDescs.CD_char};
    int[] argsExpected = {-128, -32768, 65535};
    for (int i = 0; i < types.length; i++) {
      DynamicConstantDesc<?> desc = (DynamicConstantDesc<?>)narrow[i].describeConstable().orElseThrow();
      check(desc.constantType().equals(types[i]));
      check(desc.bootstrapMethod().equals(ConstantDescs.BSM_EXPLICIT_CAST));
      check(desc.bootstrapArgs().length == 1 && desc.bootstrapArgs()[0].equals(argsExpected[i]));
      check(desc.resolveConstantDesc(lookup).equals(narrow[i]));
      check(!(narrow[i] instanceof ConstantDesc));
    }
    System.out.println("narrow|type|explicit-cast|value");

    check(Boolean.TRUE.describeConstable().orElseThrow() == ConstantDescs.TRUE);
    check(Boolean.FALSE.describeConstable().orElseThrow() == ConstantDescs.FALSE);
    check(ConstantDescs.TRUE.resolveConstantDesc(lookup) == Boolean.TRUE);
    check(ConstantDescs.FALSE.resolveConstantDesc(lookup) == Boolean.FALSE);
    System.out.println("boolean|descriptor|resolve");
  }
}
