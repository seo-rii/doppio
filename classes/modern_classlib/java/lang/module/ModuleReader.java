package java.lang.module;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.ByteBuffer;
import java.util.Objects;
import java.util.Optional;
import java.util.stream.Stream;

public interface ModuleReader extends Closeable {
  Optional<URI> find(String name) throws IOException;

  default Optional<InputStream> open(String name) throws IOException {
    Optional<URI> uri = find(name);
    return uri.isPresent() ? Optional.of(uri.get().toURL().openStream()) : Optional.empty();
  }

  default Optional<ByteBuffer> read(String name) throws IOException {
    Optional<InputStream> result = open(name);
    if (!result.isPresent()) return Optional.empty();
    try (InputStream input = result.get()) {
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      byte[] chunk = new byte[8192];
      for (int n; (n = input.read(chunk)) >= 0;) bytes.write(chunk, 0, n);
      return Optional.of(ByteBuffer.wrap(bytes.toByteArray()));
    }
  }

  default void release(ByteBuffer buffer) { Objects.requireNonNull(buffer); }
  Stream<String> list() throws IOException;
  void close() throws IOException;
}
