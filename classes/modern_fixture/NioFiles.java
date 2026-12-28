package classes.modern_test;

import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.spi.FileSystemProvider;
import java.util.Collections;

public final class NioFiles {
  static void check(boolean value) { if (!value) throw new AssertionError(); }
  public static void main(String[] args) throws Exception {
    Path file = Paths.get("nio-probe.txt");
    FileSystemProvider provider = file.getFileSystem().provider();
    check(!provider.exists(file));
    check(provider.readAttributesIfExists(file, BasicFileAttributes.class) == null);
    try { FileSystems.newFileSystem(file); throw new AssertionError(); }
    catch (NoSuchFileException expected) {}
    try { FileSystems.newFileSystem(file, (ClassLoader) null); throw new AssertionError(); }
    catch (NoSuchFileException expected) {}
    Files.write(file, new byte[]{3,4,5});
    try {
      check(provider.exists(file) && provider.exists(file, LinkOption.NOFOLLOW_LINKS));
      check(provider.readAttributesIfExists(file, BasicFileAttributes.class).size() == 3);
      try { provider.exists(file, new LinkOption[]{null}); throw new AssertionError(); }
      catch (NullPointerException expected) {}
      System.out.println("provider|missing|exists|attributes|links");
      try { FileSystems.newFileSystem(file); throw new AssertionError(); }
      catch (ProviderNotFoundException expected) {}
      try { FileSystems.newFileSystem(file, Collections.emptyMap()); throw new AssertionError(); }
      catch (ProviderNotFoundException expected) {}
      try { FileSystems.newFileSystem(file, Collections.emptyMap(), NioFiles.class.getClassLoader()); throw new AssertionError(); }
      catch (ProviderNotFoundException expected) {}
      try { FileSystems.newFileSystem((Path)null); throw new AssertionError(); }
      catch (NullPointerException expected) {}
      System.out.println("file-system|path|env|loader|null");
    } finally { Files.delete(file); }
  }
}
