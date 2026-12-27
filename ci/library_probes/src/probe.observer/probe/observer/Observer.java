package probe.observer;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.reflect.AccessibleObject;
import java.lang.reflect.Method;

public final class Observer {
    private static void invalidReceiver(AccessibleObject member, Object target) {
        try {
            member.canAccess(target);
            throw new AssertionError("invalid receiver ignored");
        } catch (IllegalArgumentException expected) {}
    }

    public static void denied(Class<?> friend, Class<?> vault, Object provider) throws Exception {
        Method method = friend.getMethod("code");
        Method greet = provider.getClass().getMethod("greet");
        var constructor = friend.getDeclaredConstructor();
        if (method.canAccess(null) || constructor.canAccess(null) || greet.canAccess(provider)) {
            throw new AssertionError("unexported member accessible");
        }
        invalidReceiver(method, provider);
        invalidReceiver(constructor, provider);
        invalidReceiver(greet, null);
        invalidReceiver(greet, new Object());
        try {
            method.invoke(null);
            throw new AssertionError("unqualified public invocation");
        } catch (IllegalAccessException expected) {}
        try {
            MethodHandles.lookup().findStatic(friend, "code", MethodType.methodType(int.class));
            throw new AssertionError("unqualified public lookup");
        } catch (IllegalAccessException expected) {}
        if (vault.getDeclaredMethod("code").trySetAccessible()) {
            throw new AssertionError("unqualified deep reflection");
        }
        try {
            MethodHandles.privateLookupIn(vault, MethodHandles.lookup());
            throw new AssertionError("unqualified private lookup");
        } catch (IllegalAccessException expected) {}
    }
}
