package javax.tools;

import java.io.Closeable;
import java.io.Flushable;
import java.io.IOException;
import java.util.Iterator;
import java.util.ServiceLoader;
import java.util.Set;
import javax.tools.JavaFileObject.Kind;

public interface JavaFileManager extends Closeable, Flushable, OptionChecker {
  interface Location {
    String getName();
    boolean isOutputLocation();
    default boolean isModuleOrientedLocation() { return getName().matches("\\bMODULE\\b"); }
  }

  ClassLoader getClassLoader(Location location);
  Iterable<JavaFileObject> list(Location location, String pkg, Set<Kind> kinds, boolean recurse) throws IOException;
  String inferBinaryName(Location location, JavaFileObject file);
  boolean isSameFile(FileObject a, FileObject b);
  boolean handleOption(String option, Iterator<String> remaining);
  boolean hasLocation(Location location);

  JavaFileObject getJavaFileForInput(Location location, String name, Kind kind) throws IOException;
  JavaFileObject getJavaFileForOutput(Location location, String name, Kind kind, FileObject sibling) throws IOException;
  default JavaFileObject getJavaFileForOutputForOriginatingFiles(
      Location location, String name, Kind kind, FileObject... sources) throws IOException {
    return getJavaFileForOutput(location, name, kind, sibling(sources));
  }

  FileObject getFileForInput(Location location, String pkg, String file) throws IOException;
  FileObject getFileForOutput(Location location, String pkg, String file, FileObject sibling) throws IOException;
  default FileObject getFileForOutputForOriginatingFiles(
      Location location, String pkg, String file, FileObject... sources) throws IOException {
    return getFileForOutput(location, pkg, file, sibling(sources));
  }

  private static FileObject sibling(FileObject[] sources) {
    return sources == null || sources.length == 0 ? null : sources[0];
  }

  void flush() throws IOException;
  void close() throws IOException;

  default Location getLocationForModule(Location location, String module) throws IOException {
    throw new UnsupportedOperationException();
  }

  default Location getLocationForModule(Location location, JavaFileObject file) throws IOException {
    throw new UnsupportedOperationException();
  }

  default <S> ServiceLoader<S> getServiceLoader(Location location, Class<S> service) throws IOException {
    throw new UnsupportedOperationException();
  }

  default String inferModuleName(Location location) throws IOException { throw new UnsupportedOperationException(); }

  default Iterable<Set<Location>> listLocationsForModules(Location location) throws IOException {
    throw new UnsupportedOperationException();
  }

  default boolean contains(Location location, FileObject file) throws IOException {
    throw new UnsupportedOperationException();
  }
}
