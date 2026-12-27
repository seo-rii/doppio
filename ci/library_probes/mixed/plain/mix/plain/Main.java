package mix.plain;

import java.util.Iterator;
import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import mix.spi.Echo;

public final class Main {
  public interface Candidate {}
  private static int initialized, constructed;

  public static class Good implements Candidate {
    static { initialized++; }
    public Good() { constructed++; }
    public static Candidate provider() { throw new AssertionError("class-path factory"); }
  }

  public static class Broken implements Candidate {
    public Broken() { throw new IllegalArgumentException("ctor"); }
  }

  public static class NoConstructor implements Candidate {
    private NoConstructor() {}
  }

  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  private static void bad(Iterator<?> cursor, Class<?> cause) {
    try {
      cursor.next();
      throw new AssertionError("invalid declaration");
    } catch (ServiceConfigurationError expected) {
      check(cause == null ? expected.getCause() == null : cause.isInstance(expected.getCause()));
    }
  }

  private static void providers() {
    ServiceLoader<Candidate> services = ServiceLoader.load(Candidate.class);
    Iterator<ServiceLoader.Provider<Candidate>> stream = services.stream().iterator();
    ServiceLoader.Provider<Candidate> good = stream.next();
    check(good == services.stream().findFirst().orElseThrow());
    check(good.type() == Good.class && initialized == 0 && constructed == 0);
    check(good.get() != good.get() && initialized == 1 && constructed == 2);
    Candidate first = services.findFirst().orElseThrow();
    check(constructed == 3 && first == services.iterator().next());
    ServiceLoader.Provider<Candidate> broken = stream.next();
    check(broken.type() == Broken.class);
    try {
      broken.get();
      throw new AssertionError("constructor failure");
    } catch (ServiceConfigurationError expected) {
      check(expected.getCause() instanceof IllegalArgumentException);
    }
    bad(stream, NoSuchMethodException.class);
    bad(stream, null);
    bad(stream, null);
    check(!stream.hasNext());
    services.reload();
    check(services.stream().findFirst().orElseThrow() != good);
  }

  public static void main(String[] args) {
    providers();
    ServiceLoader<Echo> loader = ServiceLoader.load(Echo.class);
    Iterator<Echo> first = loader.iterator();
    Echo item = first.next();
    if (first.hasNext() || item.value() != 17 || loader.iterator().next() != item) throw new AssertionError();
    loader.reload();
    if (loader.iterator().next() == item) throw new AssertionError();
    if (ServiceLoader.load(Echo.class, Main.class.getClassLoader()).iterator().next().value() != 17) {
      throw new AssertionError();
    }
    System.out.println("SERVICES|classpath|context|explicit|dedup|cache|reload|stream|errors");
  }
}
