package java.io;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.function.BinaryOperator;
import java.util.function.Predicate;

/** Decisions on the class and resource counts supplied by an input reader. */
@FunctionalInterface
public interface ObjectInputFilter {
  enum Status { UNDECIDED, ALLOWED, REJECTED }

  interface FilterInfo {
    Class<?> serialClass();
    long arrayLength();
    long depth();
    long references();
    long streamBytes();
  }

  Status checkInput(FilterInfo info);

  static ObjectInputFilter allowFilter(Predicate<Class<?>> predicate, Status otherStatus) {
    return DoppioInputPolicy.predicate(predicate, Status.ALLOWED, otherStatus);
  }

  static ObjectInputFilter rejectFilter(Predicate<Class<?>> predicate, Status otherStatus) {
    return DoppioInputPolicy.predicate(predicate, Status.REJECTED, otherStatus);
  }

  static ObjectInputFilter merge(ObjectInputFilter filter, ObjectInputFilter another) {
    Objects.requireNonNull(filter, "filter");
    if (another == null) return filter;
    return info -> {
      Status first = Objects.requireNonNull(filter.checkInput(info), "status");
      if (first == Status.REJECTED) return first;
      Status second = Objects.requireNonNull(another.checkInput(info), "other status");
      return second == Status.UNDECIDED ? first : second;
    };
  }

  static ObjectInputFilter rejectUndecidedClass(ObjectInputFilter filter) {
    Objects.requireNonNull(filter, "filter");
    return info -> {
      Status status = Objects.requireNonNull(filter.checkInput(info), "status");
      if (status != Status.UNDECIDED) return status;
      Class<?> type = info.serialClass();
      if (type == null) return status;
      while (type.isArray()) type = type.getComponentType();
      if (type.isPrimitive()) return status;
      FilterInfo leaf = new DoppioInputPolicy.ComponentInfo(type, info);
      return filter.checkInput(leaf) == Status.ALLOWED ? Status.ALLOWED : Status.REJECTED;
    };
  }

  /** Process-wide policies available to consumers through this API. */
  final class Config {
    private static volatile ObjectInputFilter filter;
    private static volatile BinaryOperator<ObjectInputFilter> factory;
    private static boolean factorySet;
    private static String factoryError;

    private Config() {}

    static {
      String pattern = setting("jdk.serialFilter");
      if (pattern != null) {
        try {
          filter = createFilter(pattern);
        } catch (IllegalArgumentException ignored) {
          // An invalid initial property leaves the configurable slot empty.
        }
      }
      String type = setting("jdk.serialFilterFactory");
      if (type == null) {
        factory = new BuiltinFilterFactory();
      } else {
        factorySet = true;
        try {
          factory = loadFactory(type);
        } catch (ReflectiveOperationException | RuntimeException failure) {
          factoryError = "Cannot instantiate serial filter factory " + type + ": " + failure;
        }
      }
    }

    private static String setting(String name) {
      String value = System.getProperty(name);
      return value != null ? value : java.security.Security.getProperty(name);
    }

    @SuppressWarnings("unchecked")
    private static BinaryOperator<ObjectInputFilter> loadFactory(String name) throws ReflectiveOperationException {
      return (BinaryOperator<ObjectInputFilter>) Class.forName(name, true, ClassLoader.getSystemClassLoader())
          .asSubclass(BinaryOperator.class).getConstructor().newInstance();
    }

    public static ObjectInputFilter getSerialFilter() {
      return filter;
    }

    public static void setSerialFilter(ObjectInputFilter value) {
      Objects.requireNonNull(value, "filter");
      synchronized (Config.class) {
        if (filter != null) throw new IllegalStateException("Serial filter can only be set once");
        filter = value;
      }
    }

    public static BinaryOperator<ObjectInputFilter> getSerialFilterFactory() {
      BinaryOperator<ObjectInputFilter> value = factory;
      if (value == null) throw new IllegalStateException(factoryError);
      return value;
    }

    // The first stream consumes the factory slot even for the built-in factory.
    static synchronized BinaryOperator<ObjectInputFilter> streamFactory() {
      factorySet = true;
      return getSerialFilterFactory();
    }

    public static void setSerialFilterFactory(BinaryOperator<ObjectInputFilter> value) {
      Objects.requireNonNull(value, "filterFactory");
      synchronized (Config.class) {
        if (factorySet) {
          throw new IllegalStateException(factory == null ? factoryError :
              "Cannot replace filter factory: " + factory.getClass().getName());
        }
        factorySet = true;
        factory = value;
      }
    }

    public static ObjectInputFilter createFilter(String pattern) {
      return DoppioInputPolicy.parse(Objects.requireNonNull(pattern));
    }

    private static final class BuiltinFilterFactory implements BinaryOperator<ObjectInputFilter> {
      public ObjectInputFilter apply(ObjectInputFilter current, ObjectInputFilter requested) {
        return requested;
      }
      public String toString() { return getClass().getName(); }
    }
  }
}

final class DoppioInputPolicy implements ObjectInputFilter {
  private final String pattern;
  private final List<Rule> rules = new ArrayList<>();
  private long maxArray = Long.MAX_VALUE;
  private long maxDepth = Long.MAX_VALUE;
  private long maxRefs = Long.MAX_VALUE;
  private long maxBytes = Long.MAX_VALUE;

  private DoppioInputPolicy(String pattern) { this.pattern = pattern; }

  static ObjectInputFilter predicate(Predicate<Class<?>> test, Status match, Status other) {
    Objects.requireNonNull(test, "predicate");
    Objects.requireNonNull(other, "otherStatus");
    return info -> {
      Class<?> type = info.serialClass();
      if (type == null) return Status.UNDECIDED;
      return test.test(type) ? match : other;
    };
  }

  static final class ComponentInfo implements FilterInfo {
    private final Class<?> type;
    private final long length, depth, references, bytes;

    ComponentInfo(Class<?> type, FilterInfo source) {
      this.type = type;
      length = source.arrayLength();
      depth = source.depth();
      references = source.references();
      bytes = source.streamBytes();
    }

    public Class<?> serialClass() { return type; }
    public long arrayLength() { return length; }
    public long depth() { return depth; }
    public long references() { return references; }
    public long streamBytes() { return bytes; }
  }

  static ObjectInputFilter parse(String pattern) {
    DoppioInputPolicy policy = new DoppioInputPolicy(pattern);
    boolean present = false;
    for (String term : pattern.split(";")) {
      if (term.isEmpty()) continue;
      present = true;
      int eq = term.indexOf('=');
      if (eq < 0) {
        policy.rules.add(new Rule(term));
      } else {
        String key = term.substring(0, eq);
        String value = term.substring(eq + 1);
        switch (key) {
          case "maxdepth": policy.maxDepth = limit(value); break;
          case "maxrefs": policy.maxRefs = limit(value); break;
          case "maxbytes": policy.maxBytes = limit(value); break;
          case "maxarray": policy.maxArray = limit(value); break;
          default: throw new IllegalArgumentException("unknown limit: " + key);
        }
      }
    }
    return present ? policy : null;
  }

  private static long limit(String text) {
    long value = Long.parseLong(text);
    if (value < 0) throw new IllegalArgumentException("negative limit: " + value);
    return value;
  }

  public Status checkInput(FilterInfo info) {
    long depth = info.depth(), refs = info.references(), bytes = info.streamBytes();
    if (depth < 0 || refs < 0 || bytes < 0 || depth > maxDepth || refs > maxRefs || bytes > maxBytes)
      return Status.REJECTED;
    Class<?> type = info.serialClass();
    if (type == null) return Status.UNDECIDED;
    if (type.isArray() && info.arrayLength() > maxArray) return Status.REJECTED;
    while (type.isArray()) type = type.getComponentType();
    if (!type.isPrimitive()) {
      for (Rule rule : rules) if (rule.matches(type)) return rule.status;
    }
    return Status.UNDECIDED;
  }

  public String toString() { return pattern; }

  private static final class Rule {
    final Status status;
    final String module;
    final String prefix;
    final boolean exact, onePackage;

    Rule(String term) {
      status = term.startsWith("!") ? Status.REJECTED : Status.ALLOWED;
      int start = status == Status.REJECTED ? 1 : 0;
      int slash = term.indexOf('/', start);
      if (slash == start) throw new IllegalArgumentException("module name is missing in: \"" + term + "\"");
      module = slash < 0 ? null : term.substring(start, slash);
      String name = term.substring(slash < 0 ? start : slash + 1);
      if (name.isEmpty()) throw new IllegalArgumentException("class or package missing in: \"" + term + "\"");
      exact = !name.endsWith("*");
      onePackage = name.endsWith(".*");
      boolean recursive = name.endsWith(".**");
      prefix = exact ? name : name.substring(0, name.length() - (recursive ? 2 : 1));
      if ((onePackage || recursive) && prefix.length() == 1)
        throw new IllegalArgumentException("package missing in: \"" + term + "\"");
    }

    private String moduleName(Class<?> type) {
      String name = type.getModule().getName();
      // On a class-path launch the retained boot archive has no named graph.
      // Recover only exported packages of classes defined by the boot loader.
      if (name != null || type.getClassLoader() != null) return name;
      String binary = type.getName();
      int dot = binary.lastIndexOf('.');
      return dot < 0 ? null : DoppioFilterModules.owner(binary.substring(0, dot));
    }

    boolean matches(Class<?> type) {
      if (module != null && !module.equals(moduleName(type))) return false;
      String name = type.getName();
      if (exact) return prefix.equals(name);
      return name.startsWith(prefix) && (!onePackage || name.lastIndexOf('.') == prefix.length() - 1);
    }
  }
}
