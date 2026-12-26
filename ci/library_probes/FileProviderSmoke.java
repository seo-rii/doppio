package classes.modern_test;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.ClosedChannelException;
import java.nio.channels.FileChannel;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.PathMatcher;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;
import static java.nio.file.StandardOpenOption.*;

/** One group per process. All paths are relative to a new private temporary tree. */
public final class FileProviderSmoke {
  private static final byte[] INPUT = {0, 1, 2, 3, 4, 5};

  private static void require(boolean ok, String detail) {
    if (!ok) throw new AssertionError(detail);
  }

  private static String transfer(Path root) throws IOException {
    Path from = Files.write(root.resolve("data"), INPUT);
    Path to = root.resolve("copy");
    FileChannel source = FileChannel.open(from, READ);
    FileChannel target;
    try (source; FileChannel out = FileChannel.open(to, CREATE_NEW, WRITE)) {
      target = out;
      source.position(4);
      long done = 0;
      while (done < 3) {
        long count = source.transferTo(1 + done, 3 - done, out);
        require(count > 0 && count <= 3 - done, "transferTo progress");
        done += count;
      }
      require(source.position() == 4 && out.position() == 3, "transferTo positions");
      out.position(1);
      done = 0;
      while (done < 2) {
        long count = out.transferFrom(source, 3 + done, 2 - done);
        require(count > 0 && count <= 2 - done, "transferFrom progress");
        done += count;
      }
      require(source.position() == 6 && out.position() == 1 && out.size() == 5, "transferFrom positions");
    }
    source.close();
    target.close();
    require(!source.isOpen() && !target.isOpen(), "channel still open");
    try {
      source.read(ByteBuffer.allocate(1));
      throw new AssertionError("closed read succeeded");
    } catch (ClosedChannelException expected) {}
    try {
      target.write(ByteBuffer.wrap(INPUT));
      throw new AssertionError("closed write succeeded");
    } catch (ClosedChannelException expected) {}
    require(Arrays.equals(Files.readAllBytes(to), new byte[]{1, 2, 3, 4, 5}), "transfer content");
    require(Arrays.equals(Files.readAllBytes(from), INPUT), "source changed");
    return "TRANSFER|to=3|from=2|positions=preserved|bytes=5|closed=read,write";
  }

  private static String walk(Path root) throws IOException {
    Path deep = Files.createDirectory(root.resolve("sub"));
    Path first = Files.write(root.resolve("first.txt"), INPUT);
    Path next = Files.write(deep.resolve("next.txt"), INPUT);
    Path extra = Files.write(deep.resolve("skip.bin"), INPUT);
    PathMatcher glob = root.getFileSystem().getPathMatcher("glob:*.txt");
    Set<Path> all = new HashSet<>(), matches = new HashSet<>();
    try (Stream<Path> paths = Files.walk(root)) {
      paths.forEach(path -> {
        require(all.add(path), "duplicate walk entry");
        if (glob.matches(path.getFileName())) matches.add(path);
      });
    }
    require(all.equals(Set.of(root, deep, first, next, extra)), "walk membership");
    require(matches.equals(Set.of(first, next)), "file-name glob");
    try (Stream<Path> paths = Files.walk(root, 1)) {
      require(paths.count() == 3, "depth bound");
    }
    try (DirectoryStream<Path> direct = Files.newDirectoryStream(deep, "*.txt")) {
      int count = 0;
      for (Path file : direct) {
        require(file.equals(next), "directory glob matched wrong file");
        count++;
      }
      require(count == 1, "directory glob count");
    }
    return "WALK|paths=5|depth1=3|glob=2|directory=1";
  }

  private static String attributes(Path root) throws IOException {
    Path file = Files.write(root.resolve("data"), INPUT);
    BasicFileAttributes before = Files.readAttributes(file, BasicFileAttributes.class);
    require(before.isRegularFile() && !before.isDirectory() && before.size() == 6, "typed attributes");
    Files.write(file, new byte[]{7}, APPEND);
    Map<String, Object> attrs = Files.readAttributes(file, "basic:size,isRegularFile");
    require(attrs.size() == 2 && Long.valueOf(7).equals(attrs.get("size")) &&
        Boolean.TRUE.equals(attrs.get("isRegularFile")), "named attributes");
    require(before.size() == 6 && Files.size(file) == 7, "attribute snapshot");
    try {
      Files.readAttributes(file, "doppioMissingView:size");
      throw new AssertionError("unknown view accepted");
    } catch (UnsupportedOperationException expected) {}
    return "ATTRIBUTES|snapshot=6|current=7|regular=true|unknown=UnsupportedOperationException";
  }

  private static String hardlink(Path root) throws IOException {
    Path file = Files.write(root.resolve("data"), INPUT);
    Path alias = root.resolve("alias");
    try { Files.createLink(alias, file); }
    catch (UnsupportedOperationException unsupported) { return "HARDLINK|unsupported"; }
    require(Files.isSameFile(file, alias), "different hard-link identities");
    Files.write(alias, new byte[]{7}, APPEND);
    require(Files.size(file) == 7, "hard-link write not visible");
    Files.delete(file);
    require(Arrays.equals(Files.readAllBytes(alias), new byte[]{0, 1, 2, 3, 4, 5, 7}), "surviving hard link");
    return "HARDLINK|identity=true|write=shared|afterUnlink=7";
  }

  private static String symlink(Path root) throws IOException {
    Path file = Files.write(root.resolve("data"), INPUT);
    Path alias = root.resolve("alias");
    try { Files.createSymbolicLink(alias, file.getFileName()); }
    catch (UnsupportedOperationException unsupported) { return "SYMLINK|unsupported"; }
    require(Files.isSymbolicLink(alias) && Files.readSymbolicLink(alias).equals(file.getFileName()), "link target");
    require(Files.readAttributes(alias, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isSymbolicLink(),
        "link attributes");
    require(Files.isSameFile(alias, file) && Files.size(alias) == 6, "follow link");
    Files.delete(file);
    require(!Files.exists(alias) && Files.exists(alias, LinkOption.NOFOLLOW_LINKS), "dangling link");
    return "SYMLINK|relative=true|follow=6|nofollow=link|dangling=true";
  }

  public static void main(String[] args) throws IOException {
    require(args.length == 1, "one group required");
    Path root = Files.createTempDirectory("doppio-f1-");
    String result;
    try {
      switch (args[0]) {
        case "transfer": result = transfer(root); break;
        case "walk": result = walk(root); break;
        case "attributes": result = attributes(root); break;
        case "hardlink": result = hardlink(root); break;
        case "symlink": result = symlink(root); break;
        default: throw new IllegalArgumentException(args[0]);
      }
    } finally {
      // Delete only owned paths. Never traverse a link when cleaning up.
      IOException failure = null;
      for (String name : new String[]{"alias", "copy", "data", "first.txt", "sub/next.txt", "sub/skip.bin", "sub", ""}) {
        try { Files.deleteIfExists(name.isEmpty() ? root : root.resolve(name)); }
        catch (IOException error) {
          if (failure == null) failure = error;
          else failure.addSuppressed(error);
        }
      }
      if (failure != null) throw failure;
    }
    require(!Files.exists(root, LinkOption.NOFOLLOW_LINKS), "temporary tree survived");
    System.out.println(result + "|cleanup=true");
  }
}
