package classes.modern_test;

import java.lang.invoke.*;
import java.lang.runtime.ObjectMethods;
import java.util.concurrent.TimeUnit;

public final class BootstrapFactories {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    static final int LIMIT = 83;
    static int mutable;
    public int field;

    static int plus(int value) { return value + 1; }

    public static void main(String[] args) throws Throwable {
        MethodHandles.Lookup lookup = MethodHandles.lookup();
        check(ConstantBootstraps.nullConstant(lookup, "n", Object.class) == null);
        // Initialize the descriptor catalog before asking for a primitive
        // descriptor. This avoids circular initialization on the pinned JDK 25.
        check(java.lang.constant.ConstantDescs.CD_String.descriptorString().equals("Ljava/lang/String;"));
        check(ConstantBootstraps.primitiveClass(lookup, "I", Class.class) == int.class);
        check(ConstantBootstraps.primitiveClass(lookup, "V", Class.class) == void.class);
        check(ConstantBootstraps.enumConstant(lookup, "DAYS", TimeUnit.class) == TimeUnit.DAYS);
        try { ConstantBootstraps.primitiveClass(lookup, "int", Class.class); throw new AssertionError(); }
        catch (IllegalArgumentException expected) {}
        check((int)ConstantBootstraps.getStaticFinal(lookup, "LIMIT", int.class, BootstrapFactories.class) == 83);
        check((int)ConstantBootstraps.getStaticFinal(lookup, "MAX_VALUE", int.class) == Integer.MAX_VALUE);
        try { ConstantBootstraps.getStaticFinal(lookup, "mutable", int.class, BootstrapFactories.class); throw new AssertionError(); }
        catch (IncompatibleClassChangeError expected) {}
        System.out.println("CONSTANTS|primitive=true|enum=true|static=true|nonfinal=rejected");

        MethodHandle plus = lookup.findStatic(BootstrapFactories.class, "plus", MethodType.methodType(int.class, int.class));
        check((long)ConstantBootstraps.invoke(lookup, "plus", long.class, plus, 2) == 3L);
        check((byte)ConstantBootstraps.explicitCast(lookup, "b", byte.class, 257) == 1);
        check((boolean)ConstantBootstraps.explicitCast(lookup, "b", boolean.class, 3));
        try { ConstantBootstraps.explicitCast(lookup, "b", String.class, 1); throw new AssertionError(); }
        catch (ClassCastException expected) {}
        VarHandle array = ConstantBootstraps.arrayVarHandle(lookup, "a", VarHandle.class, int[].class);
        check((int)array.get(new int[]{7,8}, 1) == 8);
        VarHandle instance = ConstantBootstraps.fieldVarHandle(lookup, "field", VarHandle.class,
            BootstrapFactories.class, int.class);
        BootstrapFactories sample = new BootstrapFactories();
        instance.set(sample, 77);
        check(sample.field == 77);
        VarHandle stat = ConstantBootstraps.staticFieldVarHandle(lookup, "mutable", VarHandle.class,
            BootstrapFactories.class, int.class);
        stat.set(123);
        check(mutable == 123);
        System.out.println("HANDLES|returnAdapted=true|cast=true|varHandles=3");

        MethodType signature = MethodType.methodType(String.class, int.class, Object.class, char.class);
        Object[] constants = {"fixed"};
        MethodHandle concat = StringConcatFactory.makeConcatWithConstants(lookup, "str", signature,
            "a\1=\2/\1\1", constants).getTarget();
        constants[0] = "changed";
        check(concat.type().equals(signature));
        check("a12=fixed/nullx".equals((String)concat.invokeExact(12, (Object)null, 'x')));
        MethodHandle pair = StringConcatFactory.makeConcat(lookup, "str",
            MethodType.methodType(Object.class, int.class, boolean.class)).dynamicInvoker();
        check("8true".equals((Object)pair.invokeExact(8,true)));
        try { StringConcatFactory.makeConcatWithConstants(lookup, "bad", signature, "x"); throw new AssertionError(); }
        catch (StringConcatException expected) {}
        try { StringConcatFactory.makeConcat(MethodHandles.publicLookup(), "bad", signature); throw new AssertionError(); }
        catch (StringConcatException expected) {}
        System.out.println("CONCAT|typed=true|recipe=true|constants=captured|invalid=2");

        MethodHandle value = lookup.findGetter(BootstrapFactories.class, "field", int.class);
        MethodType textType = MethodType.methodType(String.class, BootstrapFactories.class);
        CallSite text = (CallSite)ObjectMethods.bootstrap(lookup,"toString",textType,
            BootstrapFactories.class,"field",value);
        check("BootstrapFactories[field=77]".equals((String)text.getTarget().invokeExact(sample)));
        MethodHandle hash = (MethodHandle)ObjectMethods.bootstrap(lookup, "hashCode", MethodHandle.class,
            BootstrapFactories.class, "", value);
        check((int)hash.invokeExact(sample) == 77);
        MethodHandle equal = (MethodHandle)ObjectMethods.bootstrap(lookup, "equals", MethodHandle.class,
            BootstrapFactories.class,"",value);
        BootstrapFactories other = new BootstrapFactories();
        check(!(boolean)equal.invokeExact(sample, (Object)other));
        other.field = sample.field;
        check((boolean)equal.invokeExact(sample, (Object)other));
        System.out.println("COMPONENTS|equals=true|hash=true|text=true");
    }
}
