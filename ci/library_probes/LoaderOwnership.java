package classes.modern_test;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.URL;
import java.net.URLClassLoader;
import java.net.URLStreamHandler;
import java.net.URLStreamHandlerFactory;
import java.security.SecureClassLoader;
import java.util.Arrays;
import java.util.Collections;
import java.util.Enumeration;
import java.util.Set;
import java.util.Spliterator;
import java.util.stream.Stream;

public class LoaderOwnership {
  public static class Payload {}

  private static class Named extends ClassLoader {
    final URL marker;
    int classes, entries, lists;

    @SuppressWarnings("deprecation")
    Named(String name, ClassLoader parent) throws Exception {
      super(name, parent);
      marker = new URL("file:/test-data");
    }

    public boolean equals(Object other) { return other instanceof Named; }
    public int hashCode() { return 7; }

    @SuppressWarnings("deprecation")
    Package inherited(String name) { return getPackage(name); }

    Package createPackage(String name) { return definePackage(name, null, null, null, null, null, null, null); }

    Class<?> install(byte[] bytes) { return defineClass(Payload.class.getName(), bytes, 0, bytes.length); }

    protected Class<?> findClass(String name) throws ClassNotFoundException {
      classes++;
      if ("ok".equals(name)) return Object.class;
      if ("broken".equals(name)) throw new LinkageError(name);
      throw new ClassNotFoundException(name);
    }

    protected URL findResource(String name) {
      entries++;
      return "ok".equals(name) ? marker : null;
    }

    public Enumeration<URL> getResources(String name) throws IOException {
      lists++;
      if ("fail".equals(name)) throw new IOException(name);
      return Collections.enumeration(Arrays.asList(marker, marker));
    }

    void checkLookups() throws IOException {
      require(findClass("m", "ok") == null && findClass("", "ok") == null && classes == 0);
      require(findClass(null, "ok") == Object.class && findClass(null, "absent") == null && classes == 2);
      try {
        findClass(null, "broken");
        throw new AssertionError();
      } catch (LinkageError expected) { require(classes == 3); }
      require(findResource("m", "ok") == null && findResource("", "ok") == null && entries == 0);
      require(findResource(null, "ok") == marker && findResource(null, "absent") == null && entries == 2);
    }
  }

  private static class Secure extends SecureClassLoader {
    static final boolean registered = registerAsParallelCapable();
    Secure(String name) { super(name, null); }
  }

  private static class Factory implements URLStreamHandlerFactory {
    int jars;
    public URLStreamHandler createURLStreamHandler(String protocol) {
      if ("jar".equals(protocol)) jars++;
      return null;
    }
  }

  private static void require(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  private static void names(ClassLoader app, ClassLoader platform) throws Exception {
    require("app".equals(app.getName()) && "platform".equals(platform.getName()));
    require(app.isRegisteredAsParallelCapable() && platform.isRegisteredAsParallelCapable());
    require(new Named(null, null).getName() == null && new Secure(null).getName() == null);
    try {
      new Named("", app);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    try {
      new Secure("");
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    ClassLoader decorated = new ClassLoader("base", app) {
      @Override public String getName() { return "prefix-" + super.getName(); }
      @Override public Stream<URL> resources(String name) { return Stream.empty(); }
    };
    require("prefix-base".equals(decorated.getName()) && decorated.resources(null).count() == 0);
    Secure secure = new Secure("secure");
    require("secure".equals(secure.getName()) && secure.getParent() == null);
    require(Secure.registered && secure.isRegisteredAsParallelCapable());
    System.out.println("names|app|platform|secure|parallel");
  }

  @SuppressWarnings("deprecation")
  private static void urls(ClassLoader parent) throws Exception {
    URL entry = new URL("file:/probe/");
    URL[] path = {entry};
    Factory factory = new Factory();
    try (URLClassLoader named = new URLClassLoader("paths", path, parent);
         URLClassLoader custom = new URLClassLoader("custom", path, null, factory);
         URLClassLoader plain = new URLClassLoader(null, path, parent)) {
      path[0] = null;
      require("paths".equals(named.getName()) && named.getParent() == parent);
      require(named.isRegisteredAsParallelCapable() && named.getURLs()[0] == entry);
      require("custom".equals(custom.getName()) && custom.getParent() == null);
      require(custom.getURLs()[0] == entry && factory.jars == 1);
      require(plain.getName() == null && plain.getUnnamedModule().getClassLoader() == plain);
    }
    try {
      new URLClassLoader("", new URL[0], null);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    try {
      new URLClassLoader("", path, null, factory);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    try {
      new URLClassLoader("invalid", (URL[]) null, null);
      throw new AssertionError();
    } catch (NullPointerException expected) {}
    try {
      new URLClassLoader("invalid", path, null, factory);
      throw new AssertionError();
    } catch (NullPointerException expected) {}
    System.out.println("urls|parent|path|factory|invalid");
  }

  private static void ownership(ClassLoader app, Named first) throws Exception {
    Named second = new Named("second", app);
    require(first.equals(second) && first != second);
    require(first.getName().equals("first") && second.getName().equals("second"));
    require(first.getParent() == app && !first.isRegisteredAsParallelCapable());
    Module module = first.getUnnamedModule();
    require(module != second.getUnnamedModule() && module != app.getUnnamedModule());
    require(!module.isNamed() && module.getClassLoader() == first);
    require(LoaderOwnership.class.getModule() == app.getUnnamedModule());
    require(first.inherited("classes.modern_test") == app.getDefinedPackage("classes.modern_test"));
    require(first.getDefinedPackage("classes.modern_test") == null);
    Set<String> before = module.getPackages();
    require(before.isEmpty());
    Package owned = first.createPackage("example.local");
    require(first.getDefinedPackage("example.local") == owned);
    require(module.getPackages().contains("example.local"));
    try (InputStream in = Payload.class.getResourceAsStream("LoaderOwnership$Payload.class")) {
      Class<?> payload = first.install(in.readAllBytes());
      require(payload != Payload.class && payload.getClassLoader() == first);
      require(payload.getModule() == module && module == first.getUnnamedModule());
      require(Payload.class.getModule() == app.getUnnamedModule());
      require(module.getPackages().contains("classes.modern_test") && before.isEmpty());
      require(!module.getPackages().contains("java.lang") && second.getUnnamedModule().getPackages().isEmpty());
      module.getPackages().clear();
      require(module.getPackages().size() == 2);
      Package local = first.getDefinedPackage("classes.modern_test");
      require(local != null && local == payload.getPackage() && local != Payload.class.getPackage());
      require(first.getDefinedPackages().length == 2 && first.getDefinedPackage("example.local") == owned);
    }
    System.out.println("ownership|identity|definition|module");
  }

  private static void streams(Named loader) {
    Stream<URL> unused = loader.resources("unused");
    unused.close();
    try {
      loader.resources(null);
      throw new AssertionError();
    } catch (NullPointerException expected) {}
    Stream<URL> lazy = loader.resources("ok");
    require(loader.lists == 0 && !lazy.isParallel());
    require(lazy.count() == 2 && loader.lists == 1);
    Spliterator<URL> iterator = loader.resources("ok").spliterator();
    require(iterator.hasCharacteristics(Spliterator.IMMUTABLE | Spliterator.NONNULL));
    Stream<URL> failing = loader.resources("fail");
    require(loader.lists == 2);
    try {
      failing.count();
      throw new AssertionError();
    } catch (UncheckedIOException expected) {
      require("fail".equals(expected.getCause().getMessage()) && loader.lists == 3);
    }
    System.out.println("lookup|module|virtual|lazy|unchecked");
  }

  private static void metadata(Named loader) throws Throwable {
    Class<ClassLoader> cls = ClassLoader.class;
    require(cls.getDeclaredConstructor(String.class, cls).getModifiers() == Modifier.PROTECTED);
    require(SecureClassLoader.class.getDeclaredConstructor(String.class, cls).getModifiers() == Modifier.PROTECTED);
    require(URLClassLoader.class.getConstructor(String.class, URL[].class, cls).getModifiers() == Modifier.PUBLIC);
    Method resource = cls.getDeclaredMethod("findResource", String.class, String.class);
    require(resource.getModifiers() == Modifier.PROTECTED && resource.getExceptionTypes()[0] == IOException.class);
    require("java.lang.Class<?>".equals(cls.getDeclaredMethod("findClass", String.class, String.class)
        .getGenericReturnType().getTypeName()));
    require("java.util.stream.Stream<java.net.URL>".equals(cls.getMethod("resources", String.class)
        .getGenericReturnType().getTypeName()));
    require(cls.getMethod("getName").getModifiers() == Modifier.PUBLIC);
    require(cls.getMethod("getUnnamedModule").getModifiers() == (Modifier.PUBLIC | Modifier.FINAL));
    require(cls.getMethod("isRegisteredAsParallelCapable").getModifiers() == (Modifier.PUBLIC | Modifier.FINAL));
    require(cls.getMethod("getUnnamedModule").invoke(loader) == loader.getUnnamedModule());
    String name = (String) MethodHandles.lookup().findVirtual(cls, "getName", MethodType.methodType(String.class))
        .invokeExact((ClassLoader) loader);
    require("first".equals(name));
    System.out.println("metadata|constructors|generics|reflection|handle");
  }

  public static void main(String[] args) throws Throwable {
    ClassLoader app = ClassLoader.getSystemClassLoader();
    names(app, ClassLoader.getPlatformClassLoader());
    urls(app);
    Named loader = new Named("first", app);
    ownership(app, loader);
    loader.checkLookups();
    streams(loader);
    metadata(loader);
  }
}
