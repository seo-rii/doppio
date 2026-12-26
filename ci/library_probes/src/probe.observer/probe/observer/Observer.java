package probe.observer;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.reflect.Method;

public final class Observer {
    public static void denied(Class<?> friend, Class<?> vault) throws Exception {
        Method method = friend.getMethod("code");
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
