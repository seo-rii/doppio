package jdk.internal.doppio;

import java.lang.reflect.*;

import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.util.Objects;

public final class DoppioProxy {
  private DoppioProxy() {}
  public static Object invokeDefault(Object proxy, Method method, Object... args) throws Throwable {
    Class<?> type = proxy.getClass();
    Objects.requireNonNull(method);
    if (!Proxy.isProxyClass(type) || !method.isDefault()) throw new IllegalArgumentException("Not a default method on a proxy");
    Class<?> owner = method.getDeclaringClass();
    for (Class<?> itf : type.getInterfaces()) {
      if (!owner.isAssignableFrom(itf)) continue;
      Method inherited = itf.getMethod(method.getName(),method.getParameterTypes());
      if (!method.equals(inherited)) continue;
      MethodHandle handle = MethodHandles.privateLookupIn(owner,MethodHandles.lookup())
          .unreflectSpecial(method,owner).bindTo(proxy).asFixedArity();
      Object[] actual = args == null ? new Object[0] : args;
      if (actual.length != method.getParameterCount()) throw new IllegalArgumentException("Wrong argument count");
      return handle.invokeWithArguments(actual);
    }
    throw new IllegalArgumentException("Method not inherited by the proxy");
  }
}
