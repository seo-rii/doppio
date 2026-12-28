package classes.modern_test;

import java.io.ObjectInputFilter;
import java.io.ObjectInputFilter.Config;
import java.io.ObjectInputFilter.FilterInfo;
import java.io.ObjectInputFilter.Status;
import java.util.function.BinaryOperator;
import static java.io.ObjectInputFilter.Status.*;

public final class InputFilters {
  static final class Info implements FilterInfo {
    final Class<?> type;
    final long size, depth, refs, bytes;
    Info(Class<?> type) { this(type, -1, 0, 0, 0); }
    Info(Class<?> type, long size, long depth, long refs, long bytes) {
      this.type = type;
      this.size = size;
      this.depth = depth;
      this.refs = refs;
      this.bytes = bytes;
    }
    public Class<?> serialClass() { return type; }
    public long arrayLength() { return size; }
    public long depth() { return depth; }
    public long references() { return refs; }
    public long streamBytes() { return bytes; }
  }

  static void require(boolean value) {
    if (!value) throw new AssertionError();
  }

  static void rejects(Class<? extends RuntimeException> expected, Runnable action) {
    try { action.run(); }
    catch (RuntimeException error) {
      if (error.getClass() == expected) return;
      throw error;
    }
    throw new AssertionError(expected);
  }

  static void patterns() {
    String[] patterns = {"*", "!*", "java.base/java.lang.String", "!java.base/java.lang.*;*",
        "java.lang.St*", "java.*", "java.lang.*", "java.lang.**", "java.**", "java.lang.String;!*",
        "classes.modern_test.*", "other/java.lang.*;java.util.*", ";!java.lang.String;;*",
        "java.lang.String;!java.lang.String", " java.lang.String", "java.util.Map$Entry",
        "java.xml/org.w3c.dom.*", "java.sql/java.sql.*", "java.base/java.sql.*", "java.base/*"};
    Class<?>[] classes = {null, int.class, int[][].class, String.class, String[][].class,
        Thread.State.class, java.lang.reflect.Method.class, java.util.Map.Entry.class, InputFilters.class,
        java.sql.Connection.class, org.w3c.dom.Node.class};
    int digest = 0;
    for (String pattern : patterns) {
      ObjectInputFilter policy = Config.createFilter(pattern);
      require(policy.toString().equals(pattern));
      for (Class<?> type : classes) {
        Status status = policy.checkInput(new Info(type));
        digest = 31 * digest + status.ordinal();
      }
    }
    require(Config.createFilter("") == null && Config.createFilter(";;;") == null);
    System.out.println("patterns=" + digest);
  }

  static void limits() {
    ObjectInputFilter policy = Config.createFilter("maxdepth=0;maxdepth=2;maxbytes=8;maxarray=4;maxrefs=+3;*");
    Class<?> a = String[][].class;
    require(policy.checkInput(new Info(a, 4, 2, 3, 8)) == ALLOWED);
    require(policy.checkInput(new Info(a, 5, 2, 3, 8)) == REJECTED);
    require(policy.checkInput(new Info(a, 4, 3, 3, 8)) == REJECTED);
    require(policy.checkInput(new Info(a, 4, 2, 4, 8)) == REJECTED);
    require(policy.checkInput(new Info(a, 4, 2, 3, 9)) == REJECTED);
    require(policy.checkInput(new Info(int[].class, 5, 2, 3, 8)) == REJECTED);
    require(policy.checkInput(new Info(int[].class, 4, 2, 3, 8)) == UNDECIDED);
    require(policy.checkInput(new Info(null, 5, 2, 3, 8)) == UNDECIDED);
    require(policy.checkInput(new Info(null, -1, 2, 3, 9)) == REJECTED);
    require(policy.checkInput(new Info(String.class, 5, 2, 3, 8)) == ALLOWED);
    require(policy.checkInput(new Info(a, -1, -1, 0, 0)) == REJECTED);
    require(policy.checkInput(new Info(a, -1, 0, -1, 0)) == REJECTED);
    require(policy.checkInput(new Info(a, -1, 0, 0, -1)) == REJECTED);
    require(Config.createFilter("maxdepth=9223372036854775807")
        .checkInput(new Info(a, 0, Long.MAX_VALUE, 0, 0)) == UNDECIDED);
    System.out.println("limits=boundaries|array|depth|refs|bytes|negative");
  }

  static void errors() {
    for (String p : new String[]{"!", "/class", "module/", ".*", "!.**", "java.base/.*",
        "maxdepth=-1", "other=1", "!maxarray=1"})
      rejects(IllegalArgumentException.class, () -> Config.createFilter(p));
    for (String p : new String[]{"maxdepth=", "maxbytes=3x", "maxrefs=9223372036854775808"})
      rejects(NumberFormatException.class, () -> Config.createFilter(p));
    rejects(NullPointerException.class, () -> Config.createFilter(null));
    rejects(NullPointerException.class, () -> ObjectInputFilter.rejectFilter(null, ALLOWED));
    rejects(NullPointerException.class, () -> ObjectInputFilter.allowFilter(c -> true, null));
    rejects(NullPointerException.class, () -> ObjectInputFilter.merge(null, null));
    rejects(NullPointerException.class, () -> ObjectInputFilter.rejectUndecidedClass(null));
    System.out.println("errors=patterns|limit|overflow|null");
  }

  static void predicates() {
    int[] calls = {0};
    ObjectInputFilter allow = ObjectInputFilter.allowFilter(c -> {
      calls[0]++;
      return c == String.class;
    }, REJECTED);
    ObjectInputFilter reject = ObjectInputFilter.rejectFilter(c -> c.isArray(), ALLOWED);
    require(allow.checkInput(new Info(null)) == UNDECIDED && calls[0] == 0);
    require(allow.checkInput(new Info(String.class)) == ALLOWED && calls[0] == 1);
    require(allow.checkInput(new Info(String[].class)) == REJECTED && calls[0] == 2);
    require(reject.checkInput(new Info(null)) == UNDECIDED);
    require(reject.checkInput(new Info(int[].class)) == REJECTED);
    require(reject.checkInput(new Info(int.class)) == ALLOWED);
    System.out.println("predicates=allow|reject|null|primitive");
  }

  static void merge() {
    Info info = new Info(String.class);
    for (Status a : Status.values()) for (Status b : Status.values()) {
      StringBuilder order = new StringBuilder();
      ObjectInputFilter first = i -> { require(i == info); order.append('1'); return a; };
      ObjectInputFilter second = i -> { require(i == info); order.append('2'); return b; };
      ObjectInputFilter combined = ObjectInputFilter.merge(first, second);
      require(ObjectInputFilter.merge(first, null) == first);
      Status expected = a == REJECTED || b == REJECTED ? REJECTED :
          a == ALLOWED || b == ALLOWED ? ALLOWED : UNDECIDED;
      require(combined.checkInput(info) == expected);
      require(order.toString().equals(a == REJECTED ? "1" : "12"));
    }
    ObjectInputFilter unknown = i -> UNDECIDED;
    rejects(NullPointerException.class, () -> ObjectInputFilter.merge(i -> null, unknown).checkInput(info));
    rejects(NullPointerException.class, () -> ObjectInputFilter.merge(unknown, i -> null).checkInput(info));
    System.out.println("merge=9|priority|order|short-circuit|identity");
  }

  static void undecided() {
    int[] calls = {0};
    ObjectInputFilter policy = ObjectInputFilter.rejectUndecidedClass(i -> {
      calls[0]++;
      if (i.serialClass() != String.class) return UNDECIDED;
      require(i.arrayLength() == 6 && i.depth() == 5 && i.references() == 4 && i.streamBytes() == 3);
      return ALLOWED;
    });
    require(policy.checkInput(new Info(String[][].class, 6, 5, 4, 3)) == ALLOWED && calls[0] == 2);
    require(policy.checkInput(new Info(null)) == UNDECIDED);
    require(policy.checkInput(new Info(int[].class)) == UNDECIDED);
    require(policy.checkInput(new Info(InputFilters.class)) == REJECTED);
    require(policy.checkInput(new Info(InputFilters[].class)) == REJECTED);
    require(ObjectInputFilter.rejectUndecidedClass(i -> REJECTED).checkInput(new Info(null)) == REJECTED);
    System.out.println("undecided=leaf|counters|primitive|rejection");
  }

  static void configuration() {
    ObjectInputFilter first = Config.createFilter("java.lang.*");
    ObjectInputFilter second = Config.createFilter("!*");
    require(Config.getSerialFilter() == null);
    BinaryOperator<ObjectInputFilter> factory = Config.getSerialFilterFactory();
    require(factory.apply(null, first) == first && factory.apply(first, second) == second &&
        factory.apply(first, null) == null);
    rejects(NullPointerException.class, () -> Config.setSerialFilter(null));
    Config.setSerialFilter(first);
    require(Config.getSerialFilter() == first);
    rejects(IllegalStateException.class, () -> Config.setSerialFilter(second));
    rejects(NullPointerException.class, () -> Config.setSerialFilterFactory(null));
    BinaryOperator<ObjectInputFilter> custom = (a,b) -> a;
    Config.setSerialFilterFactory(custom);
    require(Config.getSerialFilterFactory() == custom);
    require(Config.getSerialFilterFactory().apply(first, second) == first);
    rejects(IllegalStateException.class, () -> Config.setSerialFilterFactory(factory));
    System.out.println("configuration=default|custom|identity|one-shot");
  }

  public static void main(String... args) {
    patterns();
    limits();
    errors();
    predicates();
    merge();
    undecided();
    configuration();
  }
}
