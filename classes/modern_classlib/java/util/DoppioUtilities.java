package java.util;

import java.io.IOException;
import java.io.InputStream;
import java.util.random.RandomGenerator;
import java.util.stream.Stream;

/** Operations shared by the retained collection, locale and statistics classes. */
final class DoppioUtilities {
  private DoppioUtilities() {}

  private static int capacity(int size) {
    if (size < 0) throw new IllegalArgumentException("Negative number of elements: " + size);
    return (int) Math.ceil(size / 0.75);
  }

  static <K,V> HashMap<K,V> newHashMap(int size) { return new HashMap<>(capacity(size)); }
  static <K,V> WeakHashMap<K,V> newWeakHashMap(int size) { return new WeakHashMap<>(capacity(size)); }
  static <E> HashSet<E> newHashSet(int size) { return new HashSet<>(capacity(size)); }

  static <T> void shuffle(List<T> list, RandomGenerator random) {
    int size = list.size();
    if (size < 5 || list instanceof RandomAccess) {
      for (int n = size; n > 1; n--) Collections.swap(list, n - 1, random.nextInt(n));
    } else {
      List<T> copy = new ArrayList<>(list);
      shuffle(copy, random);
      ListIterator<T> iterator = list.listIterator();
      for (T item : copy) {
        iterator.next();
        iterator.set(item);
      }
    }
  }

  static boolean populated(long count) {
    if (count < 0) throw new IllegalArgumentException("Negative count value");
    return count != 0;
  }

  static void validate(long min, long max) {
    if (min > max) throw new IllegalArgumentException("Minimum greater than maximum");
  }

  static void validate(double min, double max, double sum) {
    if (min > max) throw new IllegalArgumentException("Minimum greater than maximum");
    if (Double.isNaN(min) != Double.isNaN(max) || Double.isNaN(max) != Double.isNaN(sum))
      throw new IllegalArgumentException("Some, not all, of the minimum, maximum, or sum is NaN");
  }

  static String getNumericCodeAsString(Currency currency) {
    int code = currency.getNumericCode();
    return (code < 10 ? "00" : code < 100 ? "0" : "") + code;
  }

  static Stream<Currency> availableCurrencies() { return Currency.getAvailableCurrencies().stream(); }
  static Stream<String> availableIDs() { return Arrays.stream(TimeZone.getAvailableIDs()); }
  static Stream<String> availableIDs(int rawOffset) { return Arrays.stream(TimeZone.getAvailableIDs(rawOffset)); }

  static ResourceBundle getBundle(String name, Module module) {
    return getBundle(name, Locale.getDefault(), module);
  }

  static ResourceBundle getBundle(String name, Locale locale, Module module) {
    Objects.requireNonNull(name);
    Objects.requireNonNull(locale);
    ClassLoader loader = module.getClassLoader();
    if (!module.isNamed() && loader != null) return ResourceBundle.getBundle(name, locale, loader);
    // Keep the lookup cache separate from unnamed-module lookups with the
    // same base name and constrain both formats to the requested module.
    return ResourceBundle.getBundle(name, locale, new ClassLoader(loader) {}, new ResourceBundle.Control() {
      public ResourceBundle newBundle(String base, Locale candidate, String format,
          ClassLoader ignored, boolean reload) throws InstantiationException, IllegalAccessException, IOException {
        String binary = toBundleName(base, candidate);
        if ("java.class".equals(format)) {
          Class<?> type = Class.forName(module, binary);
          if (type == null || type.getModule() != module || !ResourceBundle.class.isAssignableFrom(type)) return null;
          return type.asSubclass(ResourceBundle.class).newInstance();
        }
        String path = toResourceName(binary, "properties");
        try (InputStream input = module.getResourceAsStream(path)) {
          return input == null ? null : new PropertyResourceBundle(input);
        }
      }
    });
  }
}
