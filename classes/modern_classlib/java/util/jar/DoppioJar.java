package java.util.jar;

import java.io.IOException;
import java.util.Enumeration;
import java.util.Objects;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.io.InputStream;

/** The archive's physical entries always remain available to the retained
 * ZipFile. A versioned view changes only the logical lookup name. */
final class DoppioJar {
  private static final String PREFIX = "META-INF/versions/";
  private static final Runtime$Version BASE = Runtime$Version.parse("8");
  private static final String ENABLED = System.getProperty("jdk.util.jar.enableMultiRelease", "true");
  private static final Runtime$Version RUNTIME = current();

  private DoppioJar() {}

  private static Runtime$Version current() {
    int feature = Integer.getInteger("doppio.java.release", 17);
    int requested = Integer.getInteger("jdk.util.jar.version", feature);
    return version(Math.min(feature, requested));
  }

  private static Runtime$Version version(int feature) {
    return feature <= 8 ? BASE : Runtime$Version.parse(Integer.toString(feature));
  }

  static Runtime$Version baseVersion() { return BASE; }
  static Runtime$Version runtimeVersion() { return RUNTIME; }

  static boolean isMultiRelease(ZipFile archive) {
    if ("false".equalsIgnoreCase(ENABLED)) return false;
    try {
      ZipEntry metadata = archive.getEntry("META-INF/MANIFEST.MF");
      if (metadata == null) return false;
      try (InputStream stream = archive.getInputStream(metadata)) {
        return Boolean.parseBoolean(new Manifest(stream).getMainAttributes().getValue("Multi-Release"));
      }
    } catch (IOException ex) {
      return false;
    }
  }

  static int target(Runtime$Version version) {
    return Math.max(8, version.major());
  }

  private static int feature(int requested) {
    return "force".equalsIgnoreCase(ENABLED) ? RUNTIME.major() : Math.max(8, requested);
  }

  static Runtime$Version getVersion(ZipFile archive, int requested) {
    return isMultiRelease(archive) ? version(feature(requested)) : BASE;
  }

  // Only decimal version directories in the eligible range can shadow an
  // ordinary entry. Neither the manifest nor metadata under META-INF move.
  private static int versionOf(String path, int max) {
    int end = path.indexOf('/', PREFIX.length());
    if (end <= PREFIX.length() || end == path.length() - 1 || path.startsWith("META-INF/", end + 1))
      return -1;
    String part = path.substring(PREFIX.length(), end);
    if (part.charAt(0) == '0' || part.charAt(0) == '+') return -1;
    try {
      int number = Integer.parseInt(part);
      return number >= 9 && number <= max ? number : -1;
    } catch (NumberFormatException invalid) {
      return -1;
    }
  }

  private static String logical(String path) {
    return path.substring(path.indexOf('/', PREFIX.length()) + 1);
  }

  static String physical(ZipFile archive, String name, int requested) {
    Objects.requireNonNull(name);
    int max = feature(requested);
    if (max <= 8 || name.startsWith("META-INF/") || !isMultiRelease(archive)) return name;
    int best = 8;
    String result = name;
    Enumeration<? extends ZipEntry> entries = archive.entries();
    while (entries.hasMoreElements()) {
      String path = entries.nextElement().getName();
      if (!path.startsWith(PREFIX)) continue;
      int v = versionOf(path, max);
      if (v > best && name.equals(logical(path))) {
        result = path;
        best = v;
      }
    }
    return result;
  }

  static ZipEntry view(ZipEntry raw, String logical) {
    if (raw == null || !raw.getName().startsWith(PREFIX) || raw.getName().equals(logical)) return raw;
    return new View((JarEntry) raw, logical);
  }

  static ZipEntry physical(ZipEntry entry) {
    return entry instanceof View ? ((View) entry).entry : entry;
  }

  static Stream<JarEntry> versionedStream(ZipFile archive, int requested) {
    if (!isMultiRelease(archive)) return archive.stream().map(e -> (JarEntry) e);
    int max = feature(requested);
    return archive.stream().map(ZipEntry::getName)
        .filter(name -> !name.startsWith(PREFIX) || versionOf(name, max) >= 9)
        .map(name -> name.startsWith(PREFIX) ? logical(name) : name)
        .distinct().map(name -> (JarEntry) archive.getEntry(name));
  }

  private static final class View extends JarEntry {
    final JarEntry entry;
    final String name;

    View(JarEntry entry, String name) {
      super(entry);
      this.entry = entry;
      this.name = name;
    }

    public String getName() { return name; }
    public String getRealName() { return entry.getName(); }
    public Attributes getAttributes() throws IOException { return entry.getAttributes(); }
  }
}
