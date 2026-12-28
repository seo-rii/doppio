package java.nio.file;

import java.io.IOException;
import java.nio.file.spi.FileSystemProvider;
import java.util.Collections;
import java.util.Map;
import java.util.Objects;
import java.util.ServiceLoader;

final class DoppioFileSystems {
  private DoppioFileSystems() {}

  static FileSystem newFileSystem(Path path) throws IOException {
    return newFileSystem(path, Collections.emptyMap(), null);
  }

  static FileSystem newFileSystem(Path path, ClassLoader loader) throws IOException {
    return newFileSystem(path, Collections.emptyMap(), loader);
  }

  static FileSystem newFileSystem(Path path, Map<String, ?> env) throws IOException {
    return newFileSystem(path, env, null);
  }

  static FileSystem newFileSystem(Path path, Map<String, ?> env, ClassLoader loader) throws IOException {
    Objects.requireNonNull(path);
    for (FileSystemProvider provider : FileSystemProvider.installedProviders()) {
      try { return provider.newFileSystem(path, env); }
      catch (UnsupportedOperationException skipped) { }
      catch (FileSystemNotFoundException failure) {
        // The retained ZIP provider reports a missing archive as a missing filesystem.
        if ("jar".equalsIgnoreCase(provider.getScheme()) && Files.notExists(path))
          throw new NoSuchFileException(path.toString());
        throw failure;
      }
    }
    if (loader != null) {
      for (FileSystemProvider provider : ServiceLoader.load(FileSystemProvider.class, loader)) {
        try { return provider.newFileSystem(path, env); }
        catch (UnsupportedOperationException skipped) { }
      }
    }
    throw new ProviderNotFoundException("Provider not found");
  }
}
