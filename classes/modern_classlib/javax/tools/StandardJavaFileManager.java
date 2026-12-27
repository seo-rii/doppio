package javax.tools;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Iterator;

public interface StandardJavaFileManager extends JavaFileManager {
  @FunctionalInterface
  interface PathFactory {
    Path getPath(String first, String... more);
  }

  boolean isSameFile(FileObject a, FileObject b);
  Iterable<? extends JavaFileObject> getJavaFileObjectsFromFiles(Iterable<? extends File> files);

  default Iterable<? extends JavaFileObject> getJavaFileObjectsFromPaths(Collection<? extends Path> paths) {
    return getJavaFileObjectsFromFiles(files(paths));
  }

  @Deprecated(since = "13")
  default Iterable<? extends JavaFileObject> getJavaFileObjectsFromPaths(Iterable<? extends Path> paths) {
    if (paths instanceof Collection<?>) return getJavaFileObjectsFromPaths((Collection<? extends Path>) paths);
    Collection<Path> copy = new ArrayList<>();
    for (Path path : paths) copy.add(path);
    return getJavaFileObjectsFromPaths(copy);
  }

  Iterable<? extends JavaFileObject> getJavaFileObjects(File... files);
  default Iterable<? extends JavaFileObject> getJavaFileObjects(Path... paths) {
    return getJavaFileObjectsFromPaths(Arrays.asList(paths));
  }

  Iterable<? extends JavaFileObject> getJavaFileObjectsFromStrings(Iterable<String> names);
  Iterable<? extends JavaFileObject> getJavaFileObjects(String... names);
  void setLocation(Location location, Iterable<? extends File> paths) throws IOException;
  default void setLocationFromPaths(Location location, Collection<? extends Path> paths) throws IOException {
    setLocation(location, files(paths));
  }

  default void setLocationForModule(Location location, String module, Collection<? extends Path> paths)
      throws IOException {
    throw new UnsupportedOperationException();
  }

  Iterable<? extends File> getLocation(Location location);
  default Iterable<? extends Path> getLocationAsPaths(Location location) {
    Iterable<? extends File> files = getLocation(location);
    return () -> new Iterator<Path>() {
      private final Iterator<? extends File> input = files.iterator();
      @Override public boolean hasNext() { return input.hasNext(); }
      @Override public Path next() { return input.next().toPath(); }
    };
  }

  default Path asPath(FileObject file) { throw new UnsupportedOperationException(); }
  default void setPathFactory(PathFactory factory) {}

  private static Iterable<File> files(Iterable<? extends Path> paths) {
    return () -> new Iterator<File>() {
      private final Iterator<? extends Path> input = paths.iterator();
      @Override public boolean hasNext() { return input.hasNext(); }
      @Override public File next() {
        Path path = input.next();
        try {
          return path.toFile();
        } catch (UnsupportedOperationException e) {
          throw new IllegalArgumentException(path.toString(), e);
        }
      }
    };
  }
}
