package java.lang.module;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;
import java.util.jar.Attributes;
import java.util.jar.Manifest;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.stream.Stream;

/** Discover paths on demand. Earlier path entries shadow later entries,
 * while two modules of the same name in one directory are ambiguous. */
final class DoppioModulePath implements ModuleFinder {
  private final Path[] entries;
  private int next;
  private final Map<String, ModuleReference> found = new LinkedHashMap<>();

  private DoppioModulePath(Path[] entries) { this.entries = entries; }

  static ModuleFinder paths(Path[] entries) { return new DoppioModulePath(entries); }

  static ModuleFinder single(ModuleReference reference) {
    DoppioModulePath result = new DoppioModulePath(new Path[0]);
    result.found.put(reference.descriptor().name(), reference);
    return result;
  }

  static ModuleFinder compose(final ModuleFinder[] finders) {
    return new ModuleFinder() {
      public Optional<ModuleReference> find(String name) {
        Objects.requireNonNull(name);
        for (ModuleFinder finder : finders) {
          Optional<ModuleReference> ref = finder.find(name);
          if (ref.isPresent()) return ref;
        }
        return Optional.empty();
      }

      public Set<ModuleReference> findAll() {
        Map<String, ModuleReference> result = new LinkedHashMap<>();
        for (ModuleFinder finder : finders) {
          for (ModuleReference ref : finder.findAll()) result.putIfAbsent(ref.descriptor().name(), ref);
        }
        return Collections.unmodifiableSet(new LinkedHashSet<>(result.values()));
      }
    };
  }

  public Optional<ModuleReference> find(String name) {
    Objects.requireNonNull(name);
    while (!found.containsKey(name) && next < entries.length) scan(entries[next++].toFile());
    return Optional.ofNullable(found.get(name));
  }

  public Set<ModuleReference> findAll() {
    while (next < entries.length) scan(entries[next++].toFile());
    return Collections.unmodifiableSet(new LinkedHashSet<>(found.values()));
  }

  private static boolean exploded(File file) {
    return file.isDirectory() && new File(file, "module-info.class").isFile();
  }

  private void scan(File file) {
    if (!file.exists()) return;
    boolean directory = file.isDirectory() && !exploded(file);
    File[] paths = directory ? file.listFiles() : new File[] {file};
    if (paths == null) throw new FindException("Cannot list " + file);
    Arrays.sort(paths);
    Set<String> local = new LinkedHashSet<>();
    for (File path : paths) {
      if (!exploded(path) && !(path.isFile() && path.getName().endsWith(".jar"))) {
        if (directory) continue;
        throw new FindException("Unrecognized module path " + path);
      }
      try {
        ModuleReference reference = inspect(path.getAbsoluteFile());
        String name = reference.descriptor().name();
        if (!local.add(name)) throw new FindException("Duplicate module " + name);
        found.putIfAbsent(name, reference);
      } catch (IOException | InvalidModuleDescriptorException | IllegalArgumentException e) {
        throw new FindException("Cannot read module " + path, e);
      }
    }
  }

  private static ModuleReference inspect(File path) throws IOException {
    try (Reader reader = new Reader(path)) {
      Set<String> packages = new LinkedHashSet<>();
      List<String> names = reader.names();
      for (String name : names) {
        if (!name.endsWith(".class") || name.startsWith("META-INF/") || name.equals("module-info.class")) continue;
        int slash = name.lastIndexOf('/');
        if (slash < 0) throw new InvalidModuleDescriptorException("Class in unnamed package");
        String pkg = name.substring(0, slash);
        if (pkg.indexOf('.') < 0) packages.add(pkg.replace('/', '.'));
      }
      Optional<InputStream> input = reader.open("module-info.class");
      if (input.isPresent()) {
        try (InputStream bytes = input.get()) {
          return reference(path, ModuleDescriptor.read(bytes, new Supplier<Set<String>>() {
            public Set<String> get() { return packages; }
          }));
        }
      }

      String file = path.getName();
      String base = file.substring(0, file.length() - 4), version = null;
      for (int i = 0; i < base.length(); ++i) {
        if (base.charAt(i) != '-') continue;
        int j = i + 1;
        while (j < base.length() && Character.isDigit(base.charAt(j))) ++j;
        if (j > i + 1 && (j == base.length() || base.charAt(j) == '.')) {
          version = base.substring(i + 1);
          base = base.substring(0, i);
          break;
        }
      }
      Attributes attributes = new Attributes();
      Optional<InputStream> manifest = reader.open("META-INF/MANIFEST.MF");
      if (manifest.isPresent()) {
        try (InputStream bytes = manifest.get()) {
          attributes = new Manifest(bytes).getMainAttributes();
        }
      }
      String name = attributes.getValue("Automatic-Module-Name");
      if (name == null) name = base.replaceAll("[^a-zA-Z0-9]+", ".").replaceAll("^\\.|\\.$", "");
      ModuleDescriptor.Builder builder = ModuleDescriptor.newAutomaticModule(name).packages(packages);
      builder.rawVersion(version);
      String main = attributes.getValue("Main-Class");
      if (main != null) {
        main = main.trim().replace('/', '.');
        int dot = main.lastIndexOf('.');
        if (dot > 0 && packages.contains(main.substring(0, dot))) builder.mainClass(main);
      }

      String prefix = "META-INF/services/";
      for (String resource : names) {
        if (!resource.startsWith(prefix) || resource.endsWith("/")) continue;
        List<String> providers = new ArrayList<>();
        try (BufferedReader lines = new BufferedReader(new InputStreamReader(
            reader.open(resource).get(), StandardCharsets.UTF_8))) {
          for (String line; (line = lines.readLine()) != null;) {
            int comment = line.indexOf('#');
            String provider = (comment < 0 ? line : line.substring(0, comment)).trim();
            if (provider.isEmpty()) continue;
            int dot = provider.lastIndexOf('.');
            if (dot < 1 || !packages.contains(provider.substring(0, dot))) {
              throw new InvalidModuleDescriptorException("Unknown provider package");
            }
            providers.add(provider);
          }
        }
        if (!providers.isEmpty()) builder.provides(resource.substring(prefix.length()), providers);
      }
      return reference(path, builder.build());
    }
  }

  static ModuleReference reference(final File path, ModuleDescriptor descriptor) {
    URI uri = path == null ? URI.create("jrt:/" + descriptor.name()) : path.toURI();
    return new ModuleReference(descriptor, uri) {
      public ModuleReader open() throws IOException { return new Reader(path); }
    };
  }

  private static final class Reader implements ModuleReader {
    private final File path;
    private final ZipFile archive;
    private boolean closed;

    Reader(File path) throws IOException {
      this.path = path;
      File jar = path == null ? new File(System.getProperty("java.home"), "lib/rt.jar") : path;
      this.archive = jar.isDirectory() ? null : new ZipFile(jar);
    }

    private void check() throws IOException {
      if (closed) throw new IOException("Closed module reader");
    }

    private boolean valid(String name) {
      if (name.isEmpty() || name.startsWith("/") || name.indexOf('\\') >= 0 || name.indexOf(0) >= 0) return false;
      for (String part : name.split("/")) {
        if (part.isEmpty() || part.equals(".") || part.equals("..")) return false;
      }
      return true;
    }

    private File file(String name) throws IOException {
      File root = path.getCanonicalFile(), target = new File(root, name).getCanonicalFile();
      return target.toPath().startsWith(root.toPath()) && target.exists() ? target : null;
    }

    public Optional<URI> find(String name) throws IOException {
      check();
      if (!valid(name)) return Optional.empty();
      if (archive == null) {
        File target = file(name);
        return target == null ? Optional.empty() : Optional.of(target.toURI());
      }
      if (archive.getEntry(name) == null) return Optional.empty();
      try {
        String escaped = new URI(null, null, "/" + name, null).getRawPath().substring(1);
        return Optional.of(URI.create(path == null ? "jrt:/java.base/" + escaped :
            "jar:" + path.toURI().toASCIIString() + "!/" + escaped));
      } catch (URISyntaxException e) {
        throw new IOException(e);
      }
    }

    public Optional<InputStream> open(String name) throws IOException {
      check();
      if (!valid(name)) return Optional.empty();
      if (archive != null) {
        ZipEntry entry = archive.getEntry(name);
        return entry == null ? Optional.empty() : Optional.of(archive.getInputStream(entry));
      }
      File target = file(name);
      return target == null || !target.isFile() ? Optional.empty() : Optional.of(new FileInputStream(target));
    }

    private void walk(File directory, String prefix, List<String> out) throws IOException {
      File[] files = directory.listFiles();
      if (files == null) throw new IOException("Cannot list " + directory);
      for (File file : files) {
        if (Files.isSymbolicLink(file.toPath())) continue;
        String name = prefix + file.getName();
        if (file.isDirectory()) {
          out.add(name + "/");
          walk(file, name + "/", out);
        } else if (file.isFile()) out.add(name);
      }
    }

    List<String> names() throws IOException {
      check();
      List<String> result = new ArrayList<>();
      if (archive == null) walk(path, "", result);
      else {
        Enumeration<? extends ZipEntry> entries = archive.entries();
        while (entries.hasMoreElements()) {
          String name = entries.nextElement().getName();
          if (valid(name)) result.add(name);
        }
      }
      return result;
    }

    public Stream<String> list() throws IOException { return names().stream(); }
    public void close() throws IOException {
      if (!closed && archive != null) archive.close();
      closed = true;
    }
  }
}
