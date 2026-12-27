package java.util;

/** Iterator and cache for the named-layer overload of ServiceLoader.load.
 * A VM-owned association supplies only the providers declared for this load. */
final class DoppioLayerServices {
  private final Object[] cache;
  private int generation;

  DoppioLayerServices(int size) { cache = new Object[size]; }

  private native Object create(int index);

  public void reload() {
    Arrays.fill(cache, null);
    ++generation;
  }

  public Iterator<Object> iterator() {
    return new Iterator<Object>() {
      private final int expected = generation;
      private int index;

      public boolean hasNext() {
        if (generation != expected) throw new ConcurrentModificationException();
        return index < cache.length;
      }

      public Object next() {
        if (!hasNext()) throw new NoSuchElementException();
        int slot = index++;
        if (cache[slot] == null) cache[slot] = create(slot);
        return cache[slot];
      }
    };
  }
}
