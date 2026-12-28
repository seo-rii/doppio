package java.nio.file.spi;

import java.io.IOException;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Objects;

final class DoppioProvider {
  private DoppioProvider() {}

  static boolean exists(FileSystemProvider provider, Path path, LinkOption... options) {
    boolean follow = true;
    for (LinkOption option : options) {
      if (Objects.requireNonNull(option) == LinkOption.NOFOLLOW_LINKS) follow = false;
    }
    try {
      if (follow) provider.checkAccess(path);
      else provider.readAttributes(path, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
      return true;
    } catch (IOException missing) {
      return false;
    }
  }

  static <A extends BasicFileAttributes> A readAttributesIfExists(FileSystemProvider provider, Path path,
      Class<A> type, LinkOption... options) throws IOException {
    try {
      return provider.readAttributes(path, type, options);
    } catch (NoSuchFileException missing) {
      return null;
    }
  }
}
