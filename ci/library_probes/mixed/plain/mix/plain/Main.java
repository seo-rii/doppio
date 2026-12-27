package mix.plain;

import java.util.Iterator;
import java.util.ServiceLoader;
import mix.spi.Echo;

public final class Main {
  public static void main(String[] args) {
    ServiceLoader<Echo> loader = ServiceLoader.load(Echo.class);
    Iterator<Echo> first = loader.iterator();
    Echo item = first.next();
    if (first.hasNext() || item.value() != 17 || loader.iterator().next() != item) throw new AssertionError();
    loader.reload();
    if (loader.iterator().next() == item) throw new AssertionError();
    if (ServiceLoader.load(Echo.class, Main.class.getClassLoader()).iterator().next().value() != 17) {
      throw new AssertionError();
    }
    System.out.println("SERVICES|classpath|context|explicit|dedup|cache|reload");
  }
}
