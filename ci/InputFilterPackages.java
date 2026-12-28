import java.lang.module.ModuleFinder;
import java.util.TreeMap;
import java.util.TreeSet;

/** Export ownership for the class-path profile's bootstrap classes. */
public final class InputFilterPackages {
  public static void main(String... args) {
    var owners = new TreeMap<String, TreeSet<String>>();
    var modules = ModuleFinder.ofSystem();
    for (var dependency : modules.find("java.se").orElseThrow().descriptor().requires()) {
      var descriptor = modules.find(dependency.name()).orElseThrow().descriptor();
      var packages = new TreeSet<String>();
      for (var exported : descriptor.exports()) {
        if (!exported.isQualified()) packages.add(exported.source());
      }
      if (!packages.isEmpty()) owners.put(descriptor.name(), packages);
    }
    System.out.println("package java.io;\n");
    System.out.println("// Generated from the locked JDK 25 by ci/InputFilterPackages.java.");
    System.out.println("final class DoppioFilterModules {");
    System.out.println("  private DoppioFilterModules() {}\n");
    System.out.println("  static String owner(String packageName) {");
    System.out.println("    switch (packageName) {");
    owners.forEach((module, packages) -> {
      packages.forEach(p -> System.out.println("      case \"" + p + "\":"));
      System.out.println("        return \"" + module + "\";");
    });
    System.out.println("      default: return null;");
    System.out.println("    }");
    System.out.println("  }");
    System.out.println("}");
  }
}
