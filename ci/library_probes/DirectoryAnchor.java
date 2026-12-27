package classes.modern_test;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.file.ClosedDirectoryStreamException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SecureDirectoryStream;
import java.nio.file.attribute.BasicFileAttributeView;
import java.util.Set;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardOpenOption.*;

public final class DirectoryAnchor {
  private static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  private static int read(SecureDirectoryStream<Path> stream, Path file) throws Exception {
    try (SeekableByteChannel channel = stream.newByteChannel(file, Set.of(READ))) {
      ByteBuffer bytes = ByteBuffer.allocate(1);
      check(channel.read(bytes) == 1, "channel read");
      return bytes.get(0);
    }
  }

  private static boolean exercise(Path dir, Path old, Path target) throws Exception {
    Path file = Path.of("entry"), link = Path.of("pointer"), sub = Path.of("sub");
    Files.createDirectory(dir);
    Files.createDirectory(target);
    Files.createDirectory(dir.resolve(sub));
    Files.write(dir.resolve(file), new byte[]{42});
    Files.createSymbolicLink(dir.resolve(link),file);
    try (DirectoryStream<Path> original = Files.newDirectoryStream(dir);
         DirectoryStream<Path> destination = Files.newDirectoryStream(target)) {
      int count = 0;
      for (Path child : original) count++;
      check(count == 3, "ordinary iteration");
      if (!(original instanceof SecureDirectoryStream<?>)) return false;
      SecureDirectoryStream<Path> held = (SecureDirectoryStream<Path>) original;
      SecureDirectoryStream<Path> other = (SecureDirectoryStream<Path>) destination;

      // The name now points to an unrelated tree with the same child name.
      Files.move(dir,old);
      Files.createDirectory(dir);
      Files.write(dir.resolve(file),new byte[]{9});
      check(read(held,file)==42 && read(held,link)==42, "retained directory");
      check(held.getFileAttributeView(link,BasicFileAttributeView.class,NOFOLLOW_LINKS)
        .readAttributes().isSymbolicLink(), "nofollow attributes");
      check(held.getFileAttributeView(link,BasicFileAttributeView.class)
        .readAttributes().isRegularFile(), "follow attributes");
      try (SeekableByteChannel ignored = held.newByteChannel(link,Set.of(READ,NOFOLLOW_LINKS))) {
        throw new AssertionError("followed final symbolic link");
      } catch (IOException expected) {}

      Path fresh = Path.of("fresh"), moved = Path.of("moved");
      try (SecureDirectoryStream<Path> nested = held.newDirectoryStream(sub,NOFOLLOW_LINKS)) {
        try (SeekableByteChannel output = nested.newByteChannel(fresh,Set.of(CREATE_NEW,WRITE))) {
          check(output.write(ByteBuffer.wrap(new byte[]{77})) == 1, "create");
        }
        nested.move(fresh,other,moved);
      }
      check(read(other,moved)==77, "relative move");
      other.deleteFile(moved);
      held.deleteDirectory(sub);
      held.deleteFile(link);
      held.deleteFile(file);
      check(!Files.exists(old.resolve(file)) && Files.readAllBytes(dir.resolve(file))[0]==9, "relative delete");
      held.close();
      try {
        read(held,file);
        throw new AssertionError("closed stream");
      } catch (ClosedDirectoryStreamException expected) {}
      return true;
    }
  }

  public static void main(String[] args) throws Exception {
    Path root = Files.createTempDirectory("directory-anchor-");
    Path dir = root.resolve("dir"), old = root.resolve("old"), target = root.resolve("target");
    try {
      boolean supported = exercise(dir,old,target);
      System.out.println(supported ? "DIRECTORY|secure|rename|nofollow|nested|move|delete|close" :
        "DIRECTORY|unsupported|ordinary=true");
    } finally {
      for (Path parent : new Path[]{dir,old,target}) {
        for (String name : new String[]{"sub/fresh","sub","pointer","entry","moved"}) {
          Files.deleteIfExists(parent.resolve(name));
        }
        Files.deleteIfExists(parent);
      }
      Files.deleteIfExists(root);
    }
  }
}
