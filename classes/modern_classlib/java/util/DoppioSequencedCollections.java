package java.util;

import java.io.Serializable;
import java.util.function.BiConsumer;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.function.Predicate;

/** Read-only sequenced views for the modern Collections entry points. */
public final class DoppioSequencedCollections {
  private DoppioSequencedCollections() {}

  public static <T> SequencedCollection<T> unmodifiableSequencedCollection(SequencedCollection<? extends T> source) {
    return new ReadOnlyCollection<>(source);
  }

  public static <T> SequencedSet<T> unmodifiableSequencedSet(SequencedSet<? extends T> source) {
    return new ReadOnlySet<>(source);
  }

  @SuppressWarnings("unchecked")
  public static <K, V> SequencedMap<K, V> unmodifiableSequencedMap(SequencedMap<? extends K, ? extends V> source) {
    // Covariance is safe because the view rejects writes and protects every entry.
    return new ReadOnlyMap<>((SequencedMap<K, V>) source);
  }

  public static <E> SequencedSet<E> newSequencedSetFromMap(SequencedMap<E, Boolean> map) {
    if (!map.isEmpty()) throw new IllegalArgumentException("Map is non-empty");
    return new MapSet<>(map);
  }

  // Only the public factory requires an empty map. A reverse view keeps the
  // same mappings and delegates normal insertion to the map's own policy.
  private static final class MapSet<E> extends AbstractSet<E> implements SequencedSet<E>, Serializable {
    private static final long serialVersionUID = 1L;
    private final SequencedMap<E, Boolean> map;

    MapSet(SequencedMap<E, Boolean> map) { this.map = map; }

    public int size() { return map.size(); }
    public boolean contains(Object key) { return map.containsKey(key); }
    public boolean add(E key) { return map.put(key, Boolean.TRUE) == null; }
    public void addFirst(E key) { map.putFirst(key, Boolean.TRUE); }
    public void addLast(E key) { map.putLast(key, Boolean.TRUE); }
    public boolean remove(Object key) { return map.remove(key) != null; }
    // Preserve rejection by a read-only key view even for an empty set.
    public boolean removeAll(Collection<?> keys) { return map.keySet().removeAll(keys); }
    public boolean retainAll(Collection<?> keys) { return map.keySet().retainAll(keys); }
    public boolean removeIf(Predicate<? super E> filter) { return map.keySet().removeIf(filter); }
    public void clear() { map.clear(); }
    public Iterator<E> iterator() { return map.keySet().iterator(); }
    public Spliterator<E> spliterator() {
      Spliterator<E> keys = map.keySet().spliterator();
      if (keys.hasCharacteristics(Spliterator.ORDERED)) return keys;
      return Spliterators.spliterator(this, Spliterator.ORDERED | Spliterator.DISTINCT);
    }
    public SequencedSet<E> reversed() { return new MapSet<>(map.reversed()); }

    private E key(Map.Entry<E, Boolean> entry) {
      if (entry == null) throw new NoSuchElementException();
      return entry.getKey();
    }
    public E getFirst() { return key(map.firstEntry()); }
    public E getLast() { return key(map.lastEntry()); }
    public E removeFirst() { return key(map.pollFirstEntry()); }
    public E removeLast() { return key(map.pollLastEntry()); }
  }

  private static class ReadOnlyCollection<E> extends AbstractCollection<E>
      implements SequencedCollection<E>, Serializable {
    private static final long serialVersionUID = 1L;
    final SequencedCollection<? extends E> source;
    private final Collection<E> view;

    ReadOnlyCollection(SequencedCollection<? extends E> source) {
      this.source = Objects.requireNonNull(source);
      view = Collections.unmodifiableCollection(source);
    }

    public int size() { return source.size(); }
    public boolean isEmpty() { return source.isEmpty(); }
    public boolean contains(Object value) { return source.contains(value); }
    public boolean containsAll(Collection<?> values) { return source.containsAll(values); }
    public Iterator<E> iterator() { return view.iterator(); }
    public Spliterator<E> spliterator() { return view.spliterator(); }
    public E getFirst() { return source.getFirst(); }
    public E getLast() { return source.getLast(); }
    public SequencedCollection<E> reversed() { return new ReadOnlyCollection<>(source.reversed()); }

    // Reject even empty or otherwise ineffectual mutations before evaluating user callbacks.
    public void addFirst(E value) { throw new UnsupportedOperationException(); }
    public void addLast(E value) { throw new UnsupportedOperationException(); }
    public E removeFirst() { throw new UnsupportedOperationException(); }
    public E removeLast() { throw new UnsupportedOperationException(); }
    public boolean add(E value) { throw new UnsupportedOperationException(); }
    public boolean addAll(Collection<? extends E> values) { throw new UnsupportedOperationException(); }
    public boolean remove(Object value) { throw new UnsupportedOperationException(); }
    public boolean removeAll(Collection<?> values) { throw new UnsupportedOperationException(); }
    public boolean retainAll(Collection<?> values) { throw new UnsupportedOperationException(); }
    public boolean removeIf(Predicate<? super E> filter) { throw new UnsupportedOperationException(); }
    public void clear() { throw new UnsupportedOperationException(); }
  }

  private static final class ReadOnlySet<E> extends ReadOnlyCollection<E> implements SequencedSet<E> {
    private static final long serialVersionUID = 1L;

    ReadOnlySet(SequencedSet<? extends E> source) { super(source); }

    public SequencedSet<E> reversed() {
      return new ReadOnlySet<>(((SequencedSet<? extends E>) source).reversed());
    }
    public boolean equals(Object other) { return this == other || source.equals(other); }
    public int hashCode() { return source.hashCode(); }
  }

  /**
   * Keep the unmodifiable map's entry wrappers on both traversal paths. In particular,
   * wrapping the raw sequenced entry set alone would still allow Entry.setValue.
   */
  private static final class Entries<K, V> extends AbstractSet<Map.Entry<K, V>>
      implements SequencedSet<Map.Entry<K, V>> {
    private final SequencedMap<K, V> source;

    Entries(SequencedMap<K, V> source) { this.source = source; }

    public int size() { return source.size(); }
    public Iterator<Map.Entry<K, V>> iterator() {
      return Collections.unmodifiableMap(source).entrySet().iterator();
    }
    public Spliterator<Map.Entry<K, V>> spliterator() {
      return Spliterators.spliterator(this, Spliterator.ORDERED | Spliterator.DISTINCT);
    }
    public SequencedSet<Map.Entry<K, V>> reversed() { return new Entries<>(source.reversed()); }
  }

  private static final class ReadOnlyMap<K, V> extends AbstractMap<K, V>
      implements SequencedMap<K, V>, Serializable {
    private static final long serialVersionUID = 1L;
    private final SequencedMap<K, V> source;
    private final Map<K, V> view;

    ReadOnlyMap(SequencedMap<K, V> source) {
      this.source = Objects.requireNonNull(source);
      view = Collections.unmodifiableMap(source);
    }

    public int size() { return source.size(); }
    public boolean isEmpty() { return source.isEmpty(); }
    public boolean containsKey(Object key) { return source.containsKey(key); }
    public boolean containsValue(Object value) { return source.containsValue(value); }
    public V get(Object key) { return source.get(key); }
    public V getOrDefault(Object key, V fallback) { return source.getOrDefault(key, fallback); }
    public void forEach(BiConsumer<? super K, ? super V> action) { source.forEach(action); }
    public boolean equals(Object other) { return this == other || source.equals(other); }
    public int hashCode() { return source.hashCode(); }
    public Set<K> keySet() { return view.keySet(); }
    public Collection<V> values() { return view.values(); }
    public Set<Entry<K, V>> entrySet() { return view.entrySet(); }
    public SequencedMap<K, V> reversed() { return new ReadOnlyMap<>(source.reversed()); }
    public SequencedSet<K> sequencedKeySet() { return new ReadOnlySet<>(source.sequencedKeySet()); }
    public SequencedCollection<V> sequencedValues() { return new ReadOnlyCollection<>(source.sequencedValues()); }
    public SequencedSet<Entry<K, V>> sequencedEntrySet() { return new ReadOnlySet<>(new Entries<>(source)); }

    private Entry<K, V> snapshot(SequencedMap<K, V> order) {
      Iterator<Entry<K, V>> entries = order.entrySet().iterator();
      return entries.hasNext() ? new SimpleImmutableEntry<>(entries.next()) : null;
    }
    public Entry<K, V> firstEntry() { return snapshot(source); }
    public Entry<K, V> lastEntry() { return snapshot(source.reversed()); }

    public Entry<K, V> pollFirstEntry() { throw new UnsupportedOperationException(); }
    public Entry<K, V> pollLastEntry() { throw new UnsupportedOperationException(); }
    public V putFirst(K key, V value) { throw new UnsupportedOperationException(); }
    public V putLast(K key, V value) { throw new UnsupportedOperationException(); }
    public V put(K key, V value) { throw new UnsupportedOperationException(); }
    public void putAll(Map<? extends K, ? extends V> values) { throw new UnsupportedOperationException(); }
    public V putIfAbsent(K key, V value) { throw new UnsupportedOperationException(); }
    public V remove(Object key) { throw new UnsupportedOperationException(); }
    public boolean remove(Object key, Object value) { throw new UnsupportedOperationException(); }
    public V replace(K key, V value) { throw new UnsupportedOperationException(); }
    public boolean replace(K key, V before, V after) { throw new UnsupportedOperationException(); }
    public void replaceAll(BiFunction<? super K, ? super V, ? extends V> f) { throw new UnsupportedOperationException(); }
    public V compute(K key, BiFunction<? super K, ? super V, ? extends V> f) { throw new UnsupportedOperationException(); }
    public V computeIfAbsent(K key, Function<? super K, ? extends V> f) { throw new UnsupportedOperationException(); }
    public V computeIfPresent(K key, BiFunction<? super K, ? super V, ? extends V> f) {
      throw new UnsupportedOperationException();
    }
    public V merge(K key, V value, BiFunction<? super V, ? super V, ? extends V> f) {
      throw new UnsupportedOperationException();
    }
    public void clear() { throw new UnsupportedOperationException(); }
  }
}
