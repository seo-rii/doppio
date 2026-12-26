package java.util;

/** Sequence operations on the linked nodes of the retained bootstrap maps. */
final class DoppioLinkedHash {
  private DoppioLinkedHash() {}

  // The map lives in a private HashSet field. Keep the VM accessor private
  // and operate on the same nodes as all ordinary HashSet iterators.
  private static native <E> LinkedHashMap<E,Object> backing(LinkedHashSet<E> set);

  private static int capacity(int size) {
    if (size < 0) throw new IllegalArgumentException();
    return (int) Math.ceil(size / 0.75d);
  }

  static <K,V> LinkedHashMap<K,V> newLinkedHashMap(int size) {
    return new LinkedHashMap<K,V>(capacity(size));
  }

  static <E> LinkedHashSet<E> newLinkedHashSet(int size) {
    return new LinkedHashSet<E>(capacity(size));
  }

  private static <K,V> void move(LinkedHashMap<K,V> map, LinkedHashMap.Entry<K,V> node, boolean first) {
    if (node == (first ? map.head : map.tail)) return;
    LinkedHashMap.Entry<K,V> before = node.before, after = node.after;
    if (before == null) map.head = after;
    else before.after = after;
    if (after == null) map.tail = before;
    else after.before = before;
    if (first) {
      node.before = null;
      node.after = map.head;
      map.head.before = node;
      map.head = node;
    } else {
      node.after = null;
      node.before = map.tail;
      map.tail.after = node;
      map.tail = node;
    }
    map.modCount++;
  }

  private static <K,V> V put(LinkedHashMap<K,V> map, K key, V value, boolean first) {
    int hash = HashMap.hash(key);
    LinkedHashMap.Entry<K,V> node = (LinkedHashMap.Entry<K,V>) map.getNode(hash, key);
    if (node != null) {
      V previous = node.setValue(value);
      move(map, node, first);
      return previous;
    }
    // Perform the subclass eviction callback only after positioning.
    map.putVal(hash, key, value, false, false);
    if (first) move(map, map.tail, true);
    map.afterNodeInsertion(true);
    return null;
  }

  static <K,V> V putFirst(LinkedHashMap<K,V> map, K key, V value) {
    return put(map, key, value, true);
  }

  static <K,V> V putLast(LinkedHashMap<K,V> map, K key, V value) {
    return put(map, key, value, false);
  }

  private static <E> void add(LinkedHashSet<E> set, E item, boolean first) {
    LinkedHashMap<E,Object> map = backing(set);
    // Retain HashSet's private PRESENT sentinel and the original equal key.
    set.add(item);
    move(map, (LinkedHashMap.Entry<E,Object>) map.getNode(HashMap.hash(item), item), first);
  }

  static <E> void addFirst(LinkedHashSet<E> set, E item) { add(set, item, true); }
  static <E> void addLast(LinkedHashSet<E> set, E item) { add(set, item, false); }

  private abstract static class ReverseIterator<K,V,T> implements Iterator<T> {
    private final LinkedHashMap<K,V> map;
    private LinkedHashMap.Entry<K,V> next, current;
    private int expected;

    ReverseIterator(LinkedHashMap<K,V> map) {
      this.map = map;
      this.next = map.tail;
      this.expected = map.modCount;
    }

    public boolean hasNext() { return next != null; }

    abstract T element(LinkedHashMap.Entry<K,V> node);

    public T next() {
      if (map.modCount != expected) throw new ConcurrentModificationException();
      if (next == null) throw new NoSuchElementException();
      current = next;
      next = current.before;
      return element(current);
    }

    public void remove() {
      if (current == null) throw new IllegalStateException();
      if (map.modCount != expected) throw new ConcurrentModificationException();
      map.removeNode(current.hash, current.key, null, false, false);
      expected = map.modCount;
      current = null;
    }
  }

  static <E> SequencedSet<E> reversed(LinkedHashSet<E> set) {
    return new ReverseSet<E>(set);
  }

  private static final class ReverseSet<E> extends AbstractSet<E> implements SequencedSet<E> {
    private final LinkedHashSet<E> base;

    ReverseSet(LinkedHashSet<E> set) { base = set; }
    public SequencedSet<E> reversed() { return (SequencedSet<E>) base; }
    public int size() { return base.size(); }
    public boolean contains(Object item) { return base.contains(item); }
    public boolean remove(Object item) { return base.remove(item); }
    public void clear() { base.clear(); }
    public boolean add(E item) { return base.add(item); }
    public void addFirst(E item) { DoppioLinkedHash.addLast(base, item); }
    public void addLast(E item) { DoppioLinkedHash.addFirst(base, item); }
    public Spliterator<E> spliterator() {
      return Spliterators.spliterator(this, Spliterator.ORDERED | Spliterator.DISTINCT);
    }
    public Iterator<E> iterator() {
      return new ReverseIterator<E,Object,E>(backing(base)) {
        E element(LinkedHashMap.Entry<E,Object> node) { return node.key; }
      };
    }
  }

  static <K,V> SequencedMap<K,V> reversed(LinkedHashMap<K,V> map) {
    return new ReverseMap<K,V>(map);
  }

  private static final class ReverseMap<K,V> extends AbstractMap<K,V> implements SequencedMap<K,V> {
    private final LinkedHashMap<K,V> base;

    ReverseMap(LinkedHashMap<K,V> map) { base = map; }
    public SequencedMap<K,V> reversed() { return (SequencedMap<K,V>) base; }
    public int size() { return base.size(); }
    public boolean containsKey(Object key) { return base.containsKey(key); }
    public boolean containsValue(Object value) { return base.containsValue(value); }
    public V get(Object key) { return base.get(key); }
    public V remove(Object key) { return base.remove(key); }
    public void clear() { base.clear(); }
    public V put(K key, V value) { return base.put(key, value); }
    public V putFirst(K key, V value) { return DoppioLinkedHash.putLast(base, key, value); }
    public V putLast(K key, V value) { return DoppioLinkedHash.putFirst(base, key, value); }

    public Set<Map.Entry<K,V>> entrySet() {
      return new AbstractSet<Map.Entry<K,V>>() {
        public int size() { return base.size(); }
        public void clear() { base.clear(); }
        public boolean contains(Object item) { return base.entrySet().contains(item); }
        public boolean remove(Object item) { return base.entrySet().remove(item); }
        public Iterator<Map.Entry<K,V>> iterator() {
          return new ReverseIterator<K,V,Map.Entry<K,V>>(base) {
            Map.Entry<K,V> element(LinkedHashMap.Entry<K,V> node) { return node; }
          };
        }
        public Spliterator<Map.Entry<K,V>> spliterator() {
          return Spliterators.spliterator(this, Spliterator.ORDERED | Spliterator.DISTINCT);
        }
      };
    }
  }
}
