package java.lang;

import java.io.IOException;
import java.net.URL;
import java.util.Map;
import java.util.Objects;

final class DoppioClassLoader {
  private DoppioClassLoader() {
  }

  static native ClassLoader getPlatformClassLoader();

  static native String getName(ClassLoader loader);

  static native Module getUnnamedModule(ClassLoader loader);

  static native String[] packageNames(ClassLoader loader, boolean unnamedOnly);

  static Class<?> findClass(ClassLoader loader, String moduleName, String name) {
    if (moduleName != null) return null;
    try {
      return loader.findClass(name);
    } catch (ClassNotFoundException absent) {
      return null;
    }
  }

  static URL findResource(ClassLoader loader, String moduleName, String name) throws IOException {
    return moduleName == null ? loader.findResource(name) : null;
  }

  private static native Map<String, Package> packageTable(ClassLoader loader);

  private static native ClassLoader packageOwner(Package pkg);

  // Raw definitions do not always have an entry in the retained SDK's map.
  // Publish a Package there under its usual lock so later lookups (including
  // Class.getPackage) return that exact instance. Parent cache entries may
  // share a name but never supply a child's metadata.
  private static Package materialize(ClassLoader loader, Map<String, Package> table, String name) {
    Package pkg = table.get(name);
    if (pkg == null || packageOwner(pkg) != loader) {
      pkg = new Package(name, null, null, null, null, null, null, null, loader);
      table.put(name, pkg);
    }
    return pkg;
  }

  static Package getDefinedPackage(ClassLoader loader, String name) {
    Objects.requireNonNull(name);
    Map<String, Package> table = packageTable(loader);
    if (table == null) return null;
    synchronized (table) {
      Package pkg = table.get(name);
      if (pkg != null && packageOwner(pkg) == loader) return pkg;
      for (String local : packageNames(loader, false)) {
        if (local.equals(name)) return materialize(loader, table, local);
      }
      return null;
    }
  }

  static Package[] getDefinedPackages(ClassLoader loader) {
    Map<String, Package> table = packageTable(loader);
    if (table == null) return new Package[0];
    synchronized (table) {
      String[] names = packageNames(loader, false);
      Package[] result = new Package[names.length];
      for (int i = 0; i < names.length; i++) result[i] = materialize(loader, table, names[i]);
      return result;
    }
  }
}
