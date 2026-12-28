package classes.modern_test;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.jar.*;
import java.util.zip.ZipFile;
import java.util.stream.Collectors;

public class UtilArchive {
  static File archive(boolean enabled) throws IOException {
    var file = Files.createTempFile("versions", ".jar").toFile();
    var manifest = new Manifest();
    var main = manifest.getMainAttributes();
    main.put(Attributes.Name.MANIFEST_VERSION, "1.0");
    main.put(Attributes.Name.MULTI_RELEASE, enabled ? "true" : "false");
    try (var out = new JarOutputStream(new FileOutputStream(file), manifest)) {
      for (String path : new String[]{"data", "extra", "META-INF/versions/9/data", "META-INF/versions/9/only",
          "META-INF/versions/12/data", "META-INF/versions/15/META-INF/ignore", "META-INF/versions/42/later"}) {
        out.putNextEntry(new JarEntry(path));
        out.write(path.getBytes(StandardCharsets.UTF_8));
        out.closeEntry();
      }
    }
    return file;
  }

  static void inspect(JarFile jar) throws IOException {
    try (jar) {
      JarEntry entry = jar.getJarEntry("data");
      String value;
      try (var input = jar.getInputStream(entry)) {
        value = new String(input.readAllBytes(), StandardCharsets.UTF_8);
      }
      String visible = jar.versionedStream().map(JarEntry::getName).sorted().collect(Collectors.joining(","));
      System.out.println("view=" + jar.isMultiRelease() + "/" + jar.getVersion() + "/" + entry.getName() + "/"
          + entry.getRealName() + "/" + value + "/" + (jar.getEntry("missing") == null) + "/" + visible);
    }
  }

  public static void main(String... args) throws Exception {
    System.out.println("versions=" + JarFile.baseVersion() + "/" + JarFile.runtimeVersion() + "/"
        + Attributes.Name.MULTI_RELEASE + "/" + new JarEntry("raw").getRealName());
    File file = archive(true);
    try {
      inspect(new JarFile(file));
      for (String version : new String[]{"7", "9", "11.0.3", "21", "44"}) {
        inspect(new JarFile(file, false, ZipFile.OPEN_READ, Runtime.Version.parse(version)));
      }
    } finally {
      file.delete();
    }
    File plain = archive(false);
    try {
      inspect(new JarFile(plain, false, ZipFile.OPEN_READ, Runtime.Version.parse("21")));
    } finally {
      plain.delete();
    }
  }
}
