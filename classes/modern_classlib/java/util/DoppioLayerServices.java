package java.util;

import java.io.IOException;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.net.URL;
import java.util.function.Consumer;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

/** One loader, two independent lazy searches. Iteration caches instances,
 * whereas streams cache provider handles without initializing their classes. */
final class DoppioLayerServices {
  private final int declared;
  private final Class<?> service;
  private final ClassLoader loader;
  private final List<Object> instances = new ArrayList<>();
  private final List<ServiceLoader$Provider<Object>> providers = new ArrayList<>();
  private Discovery instanceSearch, providerSearch;
  private int generation;
  private boolean exhausted;

  DoppioLayerServices(int size, Class<?> service, ClassLoader loader) {
    this.declared = size;
    this.service = service;
    this.loader = loader;
  }

  static <S> Optional<S> findFirst(ServiceLoader<S> services) {
    Iterator<S> iterator = services.iterator();
    return iterator.hasNext() ? Optional.of(iterator.next()) : Optional.empty();
  }

  @SuppressWarnings({"rawtypes", "unchecked"})
  static <S> Stream<ServiceLoader$Provider<S>> stream(ServiceLoader<S> services) {
    return (Stream) state(services).providers();
  }

  private static native DoppioLayerServices state(ServiceLoader<?> services);
  private native Iterator<String> parse(URL resource);
  private native Class<?> providerType(int index);
  private native Object create(int index);

  public void reload() {
    instances.clear();
    providers.clear();
    instanceSearch = providerSearch = null;
    exhausted = false;
    ++generation;
  }

  private ServiceConfigurationError fail(String reason, Throwable cause) {
    return new ServiceConfigurationError(service.getName() + ": " + reason, cause);
  }

  private final class Handle implements ServiceLoader$Provider<Object> {
    private final int slot;
    private final Class<?> type;
    private final Constructor<?> constructor;

    Handle(int slot, Class<?> type, Constructor<?> constructor) {
      this.slot = slot;
      this.type = type;
      this.constructor = constructor;
    }

    public Class<?> type() { return type; }

    public Object get() {
      Object value;
      try {
        value = constructor == null ? create(slot) : constructor.newInstance();
      } catch (Throwable failure) {
        if (constructor != null && failure instanceof InvocationTargetException) {
          failure = failure.getCause();
        }
        throw fail("Cannot instantiate " + type.getName(), failure);
      }
      if (value == null) throw fail("Provider returned null", null);
      return value;
    }

    private Class<?> serviceType() { return service; }
    public boolean equals(Object other) {
      if (!(other instanceof Handle)) return false;
      Handle that = (Handle) other;
      return service == that.serviceType() && type == that.type;
    }
    public int hashCode() { return Objects.hash(service, type); }
  }

  // Search module declarations before reading any class-path resource.
  // In particular, do not even enumerate URLs to answer a module hit.
  private final class Discovery implements Iterator<ServiceLoader$Provider<Object>> {
    private int index;
    private Enumeration<URL> resources;
    private Iterator<String> names;
    private final Set<String> seen = new HashSet<>();
    private Handle pending;
    private ServiceConfigurationError error;

    private Handle lookup() {
      if (index < declared) {
        int slot = index++;
        return new Handle(slot, providerType(slot), null);
      }
      if (loader == null) return null;
      if (resources == null) {
        try {
          resources = loader.getResources("META-INF/services/" + service.getName());
        } catch (IOException e) {
          throw fail("Error locating configuration files", e);
        }
      }
      while (true) {
        if (names == null || !names.hasNext()) {
          if (!resources.hasMoreElements()) return null;
          names = parse(resources.nextElement());
          continue;
        }
        String name = names.next();
        if (!seen.add(name)) continue;
        try {
          Class<?> type = Class.forName(name, false, loader);
          // A configuration file cannot contribute a named-module class,
          // including one not listed in its own module descriptor.
          if (type.getModule().isNamed()) continue;
          if (!service.isAssignableFrom(type)) throw fail(name + " not a subtype", null);
          return new Handle(-1, type, type.getConstructor());
        } catch (ClassNotFoundException e) {
          throw fail("Provider " + name + " not found", null);
        } catch (NoSuchMethodException e) {
          throw fail(name + " has no public no-argument constructor", e);
        }
      }
    }

    public boolean hasNext() {
      if (pending == null && error == null) {
        try {
          pending = lookup();
        } catch (ServiceConfigurationError e) {
          error = e;
        }
      }
      return pending != null || error != null;
    }

    public ServiceLoader$Provider<Object> next() {
      if (!hasNext()) throw new NoSuchElementException();
      if (error != null) {
        ServiceConfigurationError failure = error;
        error = null;
        throw failure;
      }
      Handle result = pending;
      pending = null;
      return result;
    }
  }

  public Iterator<Object> iterator() {
    if (instanceSearch == null) instanceSearch = new Discovery();
    return new Iterator<Object>() {
      private final int expected = generation;
      private int index;

      public boolean hasNext() {
        if (generation != expected) throw new ConcurrentModificationException();
        return index < instances.size() || instanceSearch.hasNext();
      }

      public Object next() {
        if (!hasNext()) throw new NoSuchElementException();
        if (index == instances.size()) instances.add(instanceSearch.next().get());
        return instances.get(index++);
      }
    };
  }

  private Stream<ServiceLoader$Provider<Object>> providers() {
    if (exhausted) return providers.stream();
    if (providerSearch == null) providerSearch = new Discovery();
    return StreamSupport.stream(new Spliterator<ServiceLoader$Provider<Object>>() {
      private final int expected = generation;
      private int index;

      public boolean tryAdvance(Consumer<? super ServiceLoader$Provider<Object>> action) {
        if (generation != expected) throw new ConcurrentModificationException();
        if (index == providers.size()) {
          if (!providerSearch.hasNext()) {
            exhausted = true;
            return false;
          }
          providers.add(providerSearch.next());
        }
        action.accept(providers.get(index++));
        return true;
      }

      public Spliterator<ServiceLoader$Provider<Object>> trySplit() { return null; }
      public long estimateSize() { return Long.MAX_VALUE; }
      public int characteristics() { return Spliterator.ORDERED; }
    }, false);
  }
}
