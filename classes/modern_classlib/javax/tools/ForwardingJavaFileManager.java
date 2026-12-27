package javax.tools;

import java.io.IOException;
import java.util.Iterator;
import java.util.Objects;
import java.util.ServiceLoader;
import java.util.Set;
import javax.tools.JavaFileObject.Kind;

public class ForwardingJavaFileManager<M extends JavaFileManager> implements JavaFileManager {
  protected final M fileManager;

  protected ForwardingJavaFileManager(M delegate) {
    fileManager = Objects.requireNonNull(delegate);
  }

  @Override public ClassLoader getClassLoader(Location location) {
    return fileManager.getClassLoader(location);
  }

  @Override public Iterable<JavaFileObject> list(Location location, String pkg, Set<Kind> kinds, boolean recurse) throws IOException {
    return fileManager.list(location, pkg, kinds, recurse);
  }

  @Override public String inferBinaryName(Location location, JavaFileObject file) {
    return fileManager.inferBinaryName(location, file);
  }

  @Override public boolean isSameFile(FileObject first, FileObject second) {
    return fileManager.isSameFile(first, second);
  }

  @Override public boolean handleOption(String option, Iterator<String> remaining) {
    return fileManager.handleOption(option, remaining);
  }

  @Override public boolean hasLocation(Location location) {
    return fileManager.hasLocation(location);
  }

  @Override public int isSupportedOption(String option) {
    return fileManager.isSupportedOption(option);
  }

  @Override public JavaFileObject getJavaFileForInput(Location location, String name, Kind kind) throws IOException {
    return fileManager.getJavaFileForInput(location, name, kind);
  }

  @Override public JavaFileObject getJavaFileForOutput(Location location, String name, Kind kind, FileObject sibling) throws IOException {
    return fileManager.getJavaFileForOutput(location, name, kind, sibling);
  }

  @Override public FileObject getFileForInput(Location location, String pkg, String name) throws IOException {
    return fileManager.getFileForInput(location, pkg, name);
  }

  @Override public FileObject getFileForOutput(Location location, String pkg, String name, FileObject sibling) throws IOException {
    return fileManager.getFileForOutput(location, pkg, name, sibling);
  }

  @Override public void flush() throws IOException {
    fileManager.flush();
  }

  @Override public void close() throws IOException {
    fileManager.close();
  }

  @Override public Location getLocationForModule(Location location, String module) throws IOException {
    return fileManager.getLocationForModule(location, module);
  }

  @Override public Location getLocationForModule(Location location, JavaFileObject file) throws IOException {
    return fileManager.getLocationForModule(location, file);
  }

  @Override public <S> ServiceLoader<S> getServiceLoader(Location location, Class<S> service) throws IOException {
    return fileManager.getServiceLoader(location, service);
  }

  @Override public String inferModuleName(Location location) throws IOException {
    return fileManager.inferModuleName(location);
  }

  @Override public Iterable<Set<Location>> listLocationsForModules(Location location) throws IOException {
    return fileManager.listLocationsForModules(location);
  }

  @Override public boolean contains(Location location, FileObject file) throws IOException {
    return fileManager.contains(location, file);
  }

  // An older subclass may intercept just the single-sibling entry point.
  // Preserve that override. Otherwise pass the full provenance to the delegate.
  private boolean overridesOutput(String name, Class<?> third) {
    try {
      return getClass().getMethod(name, Location.class, String.class, third, FileObject.class)
          .getDeclaringClass() != ForwardingJavaFileManager.class;
    } catch (NoSuchMethodException missing) {
      throw new InternalError(missing);
    }
  }

  @Override public JavaFileObject getJavaFileForOutputForOriginatingFiles(
      Location location, String name, Kind kind, FileObject... sources) throws IOException {
    if (overridesOutput("getJavaFileForOutput", Kind.class)) {
      return JavaFileManager.super.getJavaFileForOutputForOriginatingFiles(location, name, kind, sources);
    }
    return fileManager.getJavaFileForOutputForOriginatingFiles(location, name, kind, sources);
  }

  @Override public FileObject getFileForOutputForOriginatingFiles(
      Location location, String pkg, String name, FileObject... sources) throws IOException {
    if (overridesOutput("getFileForOutput", String.class)) {
      return JavaFileManager.super.getFileForOutputForOriginatingFiles(location, pkg, name, sources);
    }
    return fileManager.getFileForOutputForOriginatingFiles(location, pkg, name, sources);
  }
}
