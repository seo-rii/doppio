package java.util;

/** The module portion is backed by VM-owned declarations. Only the loader
 * overloads additionally visit the class path, using its stock ServiceLoader. */
final class DoppioLayerServices {
  private final Object[] cache;
  private final ClassLoader loader;
  private final ServiceLoader<?> path;
  private int generation;

  DoppioLayerServices(int size, Class<?> service, ClassLoader loader) {
    cache = new Object[size];
    this.loader = loader;
    path = loader == null ? null : ServiceLoader.load(service, loader);
  }

  static <S> Optional<S> findFirst(ServiceLoader<S> services) {
    Iterator<S> iterator = services.iterator();
    return iterator.hasNext() ? Optional.of(iterator.next()) : Optional.empty();
  }

  private native Object create(int index);

  public void reload() {
    Arrays.fill(cache, null);
    if (path != null) path.reload();
    ++generation;
  }

  // A class-path file cannot register a class in a named module, even if
  // its module did not declare it. Inspect the resolved class without
  // initializing it. Missing providers go through the usual error path.
  Iterator<String> filter(final Iterator<String> names) {
    return new Iterator<String>() {
      private String pending;

      public boolean hasNext() {
        while (pending == null && names.hasNext()) {
          String name = names.next();
          try {
            if (Class.forName(name, false, loader).getModule().isNamed()) continue;
          } catch (ClassNotFoundException missing) {}
          pending = name;
        }
        return pending != null;
      }

      public String next() {
        if (!hasNext()) throw new NoSuchElementException();
        String result = pending;
        pending = null;
        return result;
      }
    };
  }

  public Iterator<Object> iterator() {
    return new Iterator<Object>() {
      private final int expected = generation;
      private int index;
      private Iterator<?> tail;

      public boolean hasNext() {
        if (generation != expected) throw new ConcurrentModificationException();
        if (index < cache.length) return true;
        if (path == null) return false;
        if (tail == null) tail = path.iterator();
        return tail.hasNext();
      }

      public Object next() {
        if (!hasNext()) throw new NoSuchElementException();
        if (index == cache.length) return tail.next();
        int slot = index++;
        if (cache[slot] == null) cache[slot] = create(slot);
        return cache[slot];
      }
    };
  }
}
