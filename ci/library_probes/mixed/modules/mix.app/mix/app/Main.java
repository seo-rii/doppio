package mix.app;

import java.io.File;
import java.net.URL;
import java.net.URLClassLoader;
import java.util.ConcurrentModificationException;
import java.util.Iterator;
import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import mix.spi.Echo;

public final class Main {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  private static void denied(Class<?> type) {
    try {
      ServiceLoader.load(type);
      throw new AssertionError("context loader accepted " + type);
    } catch (ServiceConfigurationError expected) {}
    try {
      ServiceLoader.load(type, Main.class.getClassLoader());
      throw new AssertionError("explicit loader accepted " + type);
    } catch (ServiceConfigurationError expected) {}
    try {
      ServiceLoader.load(ModuleLayer.boot(), type);
      throw new AssertionError("layer accepted " + type);
    } catch (ServiceConfigurationError expected) {}
  }

  private static void providers(ServiceLoader<Echo> loader, boolean mixed) {
    Echo selected = loader.findFirst().orElseThrow();
    Iterator<Echo> it = loader.iterator();
    Echo first = it.next();
    check(selected == first && loader.findFirst().orElseThrow() == first);
    check(first.value() == 11 && first.getClass().getModule().getName().equals("mix.provider"));
    Echo second = mixed ? it.next() : null;
    if (mixed) check(second.value() == 17 && !second.getClass().getModule().isNamed());
    check(!it.hasNext());
    Iterator<ServiceLoader.Provider<Echo>> handles = loader.stream().iterator();
    ServiceLoader.Provider<Echo> declared = handles.next();
    check(declared.type() == first.getClass() && declared.get() != first);
    if (mixed) {
      ServiceLoader.Provider<Echo> loose = handles.next();
      check(loose.type() == second.getClass() && loose.get() != second);
    }
    check(!handles.hasNext());
    Iterator<Echo> cached = loader.iterator();
    check(cached.next() == first && (!mixed || cached.next() == second) && !cached.hasNext());
    loader.reload();
    try {
      it.hasNext();
      throw new AssertionError("stale iterator");
    } catch (ConcurrentModificationException expected) {}
    check(loader.findFirst().orElseThrow() != first);
    Iterator<Echo> fresh = loader.iterator();
    check(fresh.next() != first && (!mixed || fresh.next() != second) && !fresh.hasNext());
  }

  public static void main(String[] args) throws Exception {
    Module app = Main.class.getModule(), api = Echo.class.getModule();
    Descriptors.verify(args);
    Discovery.checkHandles();
    denied(Echo.class);
    app.addUses(Echo.class);
    for (String name : new String[]{"mix.hidden.Hidden", "mix.spi.Internal"}) {
      Class<?> type = Class.forName(api, name);
      app.addUses(type);
      denied(type);
    }
    boolean combined = args.length == 0;
    providers(ServiceLoader.load(Echo.class), combined);
    providers(ServiceLoader.load(Echo.class, null), combined);
    ServiceLoader<Echo> isolated = ServiceLoader.load(Echo.class, new ClassLoader(null) {});
    check(!isolated.iterator().hasNext() && !isolated.findFirst().isPresent());
    check(isolated.stream().count() == 0);
    if (!combined) {
      Thread thread = Thread.currentThread();
      ClassLoader original = thread.getContextClassLoader();
      URL url = new File(args[0]).toURI().toURL();
      try (URLClassLoader child = new URLClassLoader(new URL[]{url}, Main.class.getClassLoader())) {
        thread.setContextClassLoader(child);
        providers(ServiceLoader.load(Echo.class), true);
        providers(ServiceLoader.load(Echo.class, child), true);
        providers(ServiceLoader.load(ModuleLayer.boot(), Echo.class), false);
      } finally {
        thread.setContextClassLoader(original);
      }
    }
    System.out.println("MODULES|mixed|caller|uses|context|explicit|isolation|order|dedup|reload|stream|factory|errors|descriptor");
  }
}
