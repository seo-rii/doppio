package mix.app;

import java.lang.reflect.Modifier;
import java.util.ConcurrentModificationException;
import java.util.Iterator;
import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import java.util.ServiceLoader.Provider;
import java.util.function.Supplier;
import mix.spi.Calls;

final class Discovery {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  private static void fails(Class<?> service, Class<?> expected) {
    Provider<?> provider = ServiceLoader.load(ModuleLayer.boot(), service).stream().findFirst().orElseThrow();
    check(service.isAssignableFrom(provider.type()));
    try {
      provider.get();
      throw new AssertionError("Provider.get returned a value");
    } catch (ServiceConfigurationError error) {
      check(expected == null ? error.getCause() == null : expected.isInstance(error.getCause()));
    }
  }

  static void checkHandles() {
    check(Provider.class.isInterface() && Modifier.isStatic(Provider.class.getModifiers()));
    check(Provider.class.getDeclaringClass() == ServiceLoader.class && Supplier.class.isAssignableFrom(Provider.class));
    ServiceLoader<Calls.Product> services = ServiceLoader.load(ModuleLayer.boot(), Calls.Product.class);
    Iterator<Provider<Calls.Product>> stale = services.stream().iterator();
    Provider<Calls.Product> p = services.stream().findFirst().orElseThrow();
    check(p.type().getName().equals("mix.impl.Providers$Result"));
    check(p == services.stream().findFirst().orElseThrow());
    check(Calls.initialized == 0 && Calls.created == 0);
    services.reload();
    try {
      stale.hasNext();
      throw new AssertionError("stale stream");
    } catch (ConcurrentModificationException expected) {}
    Provider<Calls.Product> fresh = services.stream().findFirst().orElseThrow();
    check(p != fresh && p.equals(fresh) && fresh.hashCode() == p.hashCode());
    check(Calls.initialized == 0 && Calls.created == 0);
    Supplier<Calls.Product> supplier = p;
    check(supplier.get().serial() == 1 && p.get().serial() == 2 && Calls.initialized == 1);
    Calls.Product first = services.findFirst().orElseThrow();
    check(first.serial() == 3 && first == services.iterator().next());
    check(fresh.get().serial() == 4 && services.stream().count() == 1 && Calls.created == 4);
    fails(Calls.Broken.class, IllegalArgumentException.class);
    fails(Calls.Throws.class, IllegalStateException.class);
    fails(Calls.Nulls.class, null);
  }
}
