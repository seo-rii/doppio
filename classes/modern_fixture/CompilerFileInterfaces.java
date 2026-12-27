package classes.modern_test;

import java.io.*;
import java.net.URI;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.*;
import javax.lang.model.SourceVersion;
import javax.tools.*;
import javax.tools.JavaFileObject.Kind;

public final class CompilerFileInterfaces implements StandardJavaFileManager {
  static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  interface Checked { void run() throws Exception; }
  static void unsupported(Checked test) throws Exception {
    try {
      test.run();
      throw new AssertionError();
    } catch (UnsupportedOperationException expected) {}
  }

  static void locations() throws Exception {
    int fingerprint = 1;
    for (var location : StandardLocation.values()) {
      check(StandardLocation.locationFor(location.name()) == location);
      fingerprint = fingerprint * 31 + location.getName().hashCode() +
          (location.isModuleOrientedLocation() ? 2 : 0) + (location.isOutputLocation() ? 1 : 0);
    }
    check(StandardLocation.locationFor("MODULE").isModuleOrientedLocation());
    check(!StandardLocation.locationFor("X_MODULE").isModuleOrientedLocation());
    check(StandardLocation.locationFor("CUSTOM_OUTPUT").isOutputLocation());
    check(StandardLocation.locationFor("CUSTOM_OUTPUT") == StandardLocation.locationFor("CUSTOM_OUTPUT"));
    check(!DocumentationTool.Location.SNIPPET_PATH.isOutputLocation());
    check(JavaCompiler.CompilationTask.class.getMethod("addModules", Iterable.class).getReturnType() == void.class);
    check(DocumentationTool.DocumentationTask.class.getMethod("addModules", Iterable.class).getReturnType() == void.class);
    System.out.println("LOCATIONS|count=" + StandardLocation.values().length + "|fingerprint=" + fingerprint);
  }

  static JavaFileObject source(String type) throws Exception {
    URI uri = URI.create("memory:///test/" + type + ".java");
    String text = "class " + type + " {}";
    if (SourceVersion.latest().ordinal() >= 25) {
      return (JavaFileObject) SimpleJavaFileObject.class.getMethod("forSource", URI.class, String.class)
          .invoke(null, uri, text);
    }
    return new SimpleJavaFileObject(uri, Kind.SOURCE) {
      public CharSequence getCharContent(boolean ignore) { return text; }
    };
  }

  void files() throws Exception {
    var a = source("Alpha");
    var b = source("Beta");
    check(a.isNameCompatible("Alpha", Kind.SOURCE) && !a.isNameCompatible("Other", Kind.SOURCE));
    check(a.getName().equals("/test/Alpha.java") && a.getKind() == Kind.SOURCE);
    check(a.openReader(true).read() == 'c' && a.getCharContent(false).toString().equals("class Alpha {}"));
    unsupported(a::openInputStream);
    System.out.println("SOURCE|factory=" + (SourceVersion.latest().ordinal() >= 25) + "|path=" + a.getName());
    var out = StandardLocation.CLASS_OUTPUT;
    getJavaFileForOutputForOriginatingFiles(out, "A", Kind.CLASS, a, b);
    check(last == a);
    getFileForOutputForOriginatingFiles(out, "p", "a.txt");
    check(last == null);
    getFileForOutputForOriginatingFiles(out, "p", "a.txt", b, a);
    check(last == b);
    var wrapper = new ForwardingJavaFileManager<>(this) {};
    wrapper.getJavaFileForOutputForOriginatingFiles(out, "B", Kind.CLASS, a, b);
    check(last == a);
    var intercepted = new ForwardingJavaFileManager<>(this) {
      @Override public FileObject getFileForOutput(Location location, String pkg, String name, FileObject origin) {
        return origin;
      }
    };
    check(intercepted.getFileForOutputForOriginatingFiles(out, "pkg", "item", b, a) == b);
    unsupported(() -> wrapper.getLocationForModule(out, "mod"));
    unsupported(() -> wrapper.getLocationForModule(out, a));
    unsupported(() -> wrapper.inferModuleName(out));
    unsupported(() -> wrapper.listLocationsForModules(out));
    unsupported(() -> wrapper.contains(out, a));
    unsupported(() -> wrapper.getServiceLoader(out, Runnable.class));
    System.out.println("OUTPUT|sibling=true|forwarded=true|moduleDefaults=6");
  }

  void paths() throws Exception {
    var loc = StandardLocation.CLASS_PATH;
    Path a = Paths.get("first"), b = Paths.get("second");
    setLocationFromPaths(loc, Arrays.asList(a, b));
    var paths = getLocationAsPaths(loc).iterator();
    check(paths.next().equals(a) && paths.next().equals(b) && !paths.hasNext());
    getJavaFileObjects(a, b);
    check(inputs.equals(Arrays.asList(a.toFile(), b.toFile())));
    unsupported(() -> setLocationForModule(loc, "m", Collections.singletonList(a)));
    unsupported(() -> asPath(null));
    StandardJavaFileManager.PathFactory factory = Paths::get;
    setPathFactory(factory);
    check(factory.getPath("first").equals(a));
    Tool tool = new Tool() {
      public int run(InputStream in, OutputStream out, OutputStream err, String... options) { throw new AssertionError(); }
      public Set<SourceVersion> getSourceVersions() { return Collections.singleton(SourceVersion.latest()); }
    };
    check(tool.name().equals(""));
    System.out.println("PATHS|ordered=2|factory=true|unsupported=2");
  }

  FileObject last;
  List<File> inputs = new ArrayList<>();
  Iterable<? extends File> location;
  public JavaFileObject getJavaFileForOutput(Location l, String n, Kind k, FileObject sibling) {
    last = sibling;
    return null;
  }
  public FileObject getFileForOutput(Location l, String p, String n, FileObject sibling) {
    last = sibling;
    return null;
  }
  public void setLocation(Location l, Iterable<? extends File> files) { location = files; }
  public Iterable<? extends File> getLocation(Location l) { return location; }
  public Iterable<JavaFileObject> getJavaFileObjectsFromFiles(Iterable<? extends File> files) {
    for (File input : files) inputs.add(input);
    return Collections.emptyList();
  }

  public Iterable<JavaFileObject> getJavaFileObjects(File... files) { throw new AssertionError(); }
  public Iterable<JavaFileObject> getJavaFileObjectsFromStrings(Iterable<String> names) { throw new AssertionError(); }
  public Iterable<JavaFileObject> getJavaFileObjects(String... names) { throw new AssertionError(); }
  public ClassLoader getClassLoader(Location l) { throw new AssertionError(); }
  public Iterable<JavaFileObject> list(Location l, String p, Set<Kind> k, boolean r) { throw new AssertionError(); }
  public String inferBinaryName(Location l, JavaFileObject f) { throw new AssertionError(); }
  public boolean isSameFile(FileObject a, FileObject b) { throw new AssertionError(); }
  public boolean handleOption(String option, Iterator<String> remaining) { throw new AssertionError(); }
  public boolean hasLocation(Location l) { throw new AssertionError(); }
  public int isSupportedOption(String option) { throw new AssertionError(); }
  public JavaFileObject getJavaFileForInput(Location l, String name, Kind kind) { throw new AssertionError(); }
  public FileObject getFileForInput(Location l, String pkg, String name) { throw new AssertionError(); }
  public void flush() {}
  public void close() {}

  public static void main(String[] args) throws Exception {
    locations();
    CompilerFileInterfaces manager = new CompilerFileInterfaces();
    manager.files();
    manager.paths();
  }
}
