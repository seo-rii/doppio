package java.lang;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URL;
import java.util.Enumeration;
import java.util.Objects;
import java.util.Spliterator;
import java.util.Spliterators;
import java.util.function.Supplier;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

public final class ClassLoader$DoppioResources {
  private ClassLoader$DoppioResources() {}

  public static void checkName(String name) {
    if (name != null && name.isEmpty()) throw new IllegalArgumentException("name must be non-empty or null");
  }

  public static void checkURLs(URL[] urls) {
    for (URL url : urls) Objects.requireNonNull(url);
  }

  public static Stream<URL> stream(ClassLoader loader, String name) {
    Objects.requireNonNull(name);
    final int traits = Spliterator.NONNULL | Spliterator.IMMUTABLE;
    return StreamSupport.stream(new Supplier<Spliterator<URL>>() {
      public Spliterator<URL> get() {
        try {
          Enumeration<URL> resources = loader.getResources(name);
          return Spliterators.spliteratorUnknownSize(resources.asIterator(), traits);
        } catch (IOException e) {
          throw new UncheckedIOException(e);
        }
      }
    }, traits, false);
  }
}
