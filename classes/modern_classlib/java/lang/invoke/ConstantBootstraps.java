package java.lang.invoke;

import java.lang.reflect.Modifier;
import java.util.Objects;

/** Java-level bootstrap entry points, also callable directly by applications. */
public final class ConstantBootstraps {
    private ConstantBootstraps() {}

    private static void check(MethodHandles.Lookup lookup, String name, Class<?> type) {
        Objects.requireNonNull(lookup);
        Objects.requireNonNull(name);
        Objects.requireNonNull(type);
    }

    public static Object nullConstant(MethodHandles.Lookup lookup, String name, Class<?> type) {
        check(lookup, name, type);
        if (type.isPrimitive()) throw new IllegalArgumentException("Primitive type " + type);
        return null;
    }

    private static final Class<?>[] PRIMITIVES = {
        boolean.class, byte.class, char.class, short.class, int.class,
        long.class, float.class, double.class, void.class
    };
    private static final Class<?>[] WRAPPERS = {
        Boolean.class, Byte.class, Character.class, Short.class, Integer.class,
        Long.class, Float.class, Double.class, Void.class
    };

    public static Class<?> primitiveClass(MethodHandles.Lookup lookup, String name, Class<?> type) {
        check(lookup, name, type);
        if (type != Class.class) throw new IllegalArgumentException();
        int index = name.length() == 1 ? "ZBCSIJFDV".indexOf(name.charAt(0)) : -1;
        if (index < 0) throw new IllegalArgumentException("Not a primitive descriptor " + name);
        return PRIMITIVES[index];
    }

    public static <E extends Enum<E>> E enumConstant(MethodHandles.Lookup lookup, String name, Class<E> type) {
        check(lookup, name, type);
        try {
            lookup.accessClass(type);
        } catch (IllegalAccessException ex) {
            throw linkage(ex);
        }
        return Enum.valueOf(type, name);
    }

    private static LinkageError linkage(ReflectiveOperationException ex) {
        LinkageError error = ex instanceof NoSuchFieldException ?
            new NoSuchFieldError(ex.getMessage()) : new IllegalAccessError(ex.getMessage());
        error.initCause(ex);
        return error;
    }

    public static Object getStaticFinal(MethodHandles.Lookup lookup, String name, Class<?> type, Class<?> owner) {
        check(lookup, name, type);
        MethodHandle getter;
        try {
            getter = lookup.findStaticGetter(owner, name, type);
        } catch (ReflectiveOperationException ex) {
            throw linkage(ex);
        }
        if (!Modifier.isFinal(lookup.revealDirect(getter).getModifiers())) {
            throw new IncompatibleClassChangeError("Not a final field " + name);
        }
        try {
            return getter.invokeWithArguments();
        } catch (RuntimeException | Error ex) {
            throw ex;
        } catch (Throwable ex) {
            throw new LinkageError("Static final field " + name, ex);
        }
    }

    public static Object getStaticFinal(MethodHandles.Lookup lookup, String name, Class<?> type) {
        Class<?> owner = type;
        for (int i = 0; i < PRIMITIVES.length; i++) {
            if (type == PRIMITIVES[i]) owner = WRAPPERS[i];
        }
        return getStaticFinal(lookup, name, type, owner);
    }

    public static Object invoke(MethodHandles.Lookup lookup, String name, Class<?> type,
                                MethodHandle target, Object... args) throws Throwable {
        check(lookup, name, type);
        Objects.requireNonNull(args);
        if (target.type().returnType() != type) {
            boolean collector = target.isVarargsCollector();
            target = target.asType(target.type().changeReturnType(type)).withVarargs(collector);
        }
        return target.invokeWithArguments(args);
    }

    public static VarHandle fieldVarHandle(MethodHandles.Lookup lookup, String name, Class<VarHandle> type,
                                           Class<?> owner, Class<?> fieldType) {
        check(lookup, name, type);
        if (type != VarHandle.class) throw new IllegalArgumentException();
        try {
            return lookup.findVarHandle(owner, name, fieldType);
        } catch (ReflectiveOperationException ex) {
            throw linkage(ex);
        }
    }

    public static VarHandle staticFieldVarHandle(MethodHandles.Lookup lookup, String name, Class<VarHandle> type,
                                                 Class<?> owner, Class<?> fieldType) {
        check(lookup, name, type);
        if (type != VarHandle.class) throw new IllegalArgumentException();
        try {
            return lookup.findStaticVarHandle(owner, name, fieldType);
        } catch (ReflectiveOperationException ex) {
            throw linkage(ex);
        }
    }

    public static VarHandle arrayVarHandle(MethodHandles.Lookup lookup, String name, Class<VarHandle> type,
                                           Class<?> arrayType) {
        check(lookup, name, type);
        if (type != VarHandle.class) throw new IllegalArgumentException();
        return MethodHandles.arrayElementVarHandle(arrayType);
    }

    public static Object explicitCast(MethodHandles.Lookup lookup, String name, Class<?> type, Object value) {
        check(lookup, name, type);
        if (type == void.class) throw new ClassCastException("Cannot convert to void");
        if (!type.isPrimitive()) return type.cast(value);
        MethodHandle cast = MethodHandles.explicitCastArguments(MethodHandles.identity(type),
            MethodType.methodType(type, Object.class));
        try {
            return cast.invokeWithArguments(value);
        } catch (RuntimeException | Error ex) {
            throw ex;
        } catch (Throwable ex) {
            throw new InternalError(ex);
        }
    }
}
