package classes.modern_test;

import java.util.*;

/** E1. Keep each family linkable in isolation. Compare actual object identities and write-through effects. */
public final class SequencedRegression {
  private static void check(boolean condition, String detail) {
    if (!condition) throw new AssertionError(detail);
  }

  private static void order(Collection<?> actual, Object... expected) {
    check(actual.size() == expected.length, "size");
    Iterator<?> it = actual.iterator();
    for (Object item : expected) check(it.hasNext() && it.next() == item, "encounter order or identity");
    check(!it.hasNext(), "extra item");
  }

  private static void raises(Class<? extends RuntimeException> expected, Runnable operation) {
    try {
      operation.run();
    } catch (RuntimeException error) {
      if (error.getClass() == expected) return;
      throw error;
    }
    throw new AssertionError("expected " + expected.getName());
  }

  private static void empty(SequencedCollection<?> view) {
    check(view.isEmpty(), "expected empty");
    raises(NoSuchElementException.class, () -> view.getFirst());
    raises(NoSuchElementException.class, () -> view.getLast());
    raises(NoSuchElementException.class, () -> view.removeFirst());
    raises(NoSuchElementException.class, () -> view.removeLast());
  }

  private static void immutable(Runnable operation) {
    raises(UnsupportedOperationException.class, operation);
  }

  private static final class Lists {
    static void run() {
      Object a = new Object(), b = new Object(), c = new Object(), d = new Object();
      List<Object> base = new ArrayList<>();
      List<Object> reverse = base.reversed();
      empty(reverse);
      check(reverse.reversed() == base, "list reverse involution");
      check(reverse instanceof RandomAccess, "lost random access");
      base.addFirst(b);
      reverse.addFirst(c);
      reverse.addLast(a);
      order(base, a, b, c);
      check(reverse.set(1, d) == b && base.get(1) == d, "replacement");
      ListIterator<Object> cursor = reverse.listIterator(1);
      cursor.add(b);
      check(cursor.previous() == b, "list iterator insertion");
      cursor.remove();
      order(reverse, c, d, a);
      reverse.subList(1, 3).clear();
      order(base, c);
      check(base.removeFirst() == c, "list endpoint removal");
      empty(reverse);
      List<Object> frozen = List.of(a, b).reversed();
      immutable(() -> frozen.set(0, c));
      immutable(() -> frozen.addLast(d));
      immutable(() -> frozen.removeFirst());
      order(frozen, b, a);
      System.out.println("LIST|reverse=live|random=true|iterator=write-through|sublist=clear|immutable=3");
    }
  }

  private static final class Deques {
    static void run() {
      Object a = new Object(), b = new Object(), c = new Object();
      Deque<Object> base = new ArrayDeque<>();
      Deque<Object> reverse = base.reversed();
      check(reverse.reversed() == base, "deque reverse involution");
      empty(reverse);
      check(reverse.pollFirst() == null && reverse.peekLast() == null, "empty deque query");
      reverse.offerFirst(a);
      base.addFirst(b);
      reverse.push(c);
      reverse.addLast(a);
      order(base, a, b, a, c);
      check(reverse.removeFirstOccurrence(a), "first occurrence");
      order(base, a, b, c);
      Iterator<Object> descending = reverse.descendingIterator();
      check(descending.next() == a, "descending direction");
      descending.remove();
      check(reverse.pop() == c && base.removeLast() == b, "stack and queue endpoints");
      empty(base);
      System.out.println("DEQUE|reverse=live|occurrence=first|descending=remove|empty=true");
    }
  }

  private static final class Linked {
    static void run() {
      LinkedList<Object> base = new LinkedList<>();
      Object a = new Object(), b = new Object(), c = new Object();
      LinkedList<Object> reverse = base.reversed();
      List<Object> list = base;
      Deque<Object> deque = base;
      SequencedCollection<Object> sequence = base;
      check(reverse.reversed() == base, "linked reverse involution");
      list.reversed().addFirst(a);
      deque.reversed().offerLast(b);
      sequence.reversed().addFirst(c);
      order(base, b, a, c);
      order(reverse, c, a, b);
      check(reverse.remove(1) == a && reverse.pollLast() == b && base.pop() == c, "linked updates");
      empty(reverse);
      System.out.println("LINKED|bridges=list,deque,collection|indexed=remove|empty=true");
    }
  }

  private static final class Sorted {
    static void run() {
      String a = new String("a"), b = new String("b"), c = new String("c");
      NavigableSet<String> set = new TreeSet<>();
      NavigableSet<String> reverse = set.reversed();
      set.add(c);
      reverse.add(a);
      reverse.add(b);
      order(reverse, c, b, a);
      immutable(() -> set.addFirst(c));
      immutable(() -> reverse.addLast(b));
      check(reverse.subSet(c, true, a, false).removeLast() == b, "range endpoint");
      check(set.removeFirst() == a && reverse.removeFirst() == c, "set ordering");
      empty(reverse);
      Object x = new Object(), y = new Object();
      NavigableMap<String, Object> map = new TreeMap<>();
      SequencedMap<String, Object> back = map.reversed();
      map.put(c, null);
      back.put(a, x);
      back.put(b, y);
      order(back.sequencedKeySet(), c, b, a);
      order(map.sequencedValues().reversed(), null, y, x);
      immutable(() -> back.putFirst(a, y));
      immutable(() -> map.putLast(b, x));
      check(back.pollFirstEntry().getKey() == c, "descending poll");
      check(map.sequencedValues().removeFirst() == x && back.pollLastEntry().getValue() == y, "value removal");
      check(map.firstEntry() == null && back.pollFirstEntry() == null, "empty sorted map");
      System.out.println("SORTED|range=live|ordered=true|positioning=unsupported|empty=true");
    }
  }

  private static final class Sets {
    static void run() {
      String a = new String("a"), b = new String("b"), c = new String("c");
      check(!((Object) new HashSet<>() instanceof SequencedSet<?>), "unordered set");
      LinkedHashSet<String> linked = new LinkedHashSet<>();
      SequencedSet<String> base = linked, reverse = linked.reversed();
      check(reverse.reversed() == base, "set reverse involution");
      empty(reverse);
      base.add(a);
      base.add(b);
      base.add(c);
      check(!base.add(new String("b")), "duplicate admission");
      linked.addFirst(new String("b"));
      order(reverse, c, a, b);
      reverse.addFirst(a);
      order(base, b, c, a);
      reverse.addLast(null);
      order(base, null, b, c, a);
      check(base.removeFirst() == null && reverse.removeFirst() == a, "nullable endpoints");
      Iterator<String> cursor = reverse.iterator();
      check(cursor.next() == c, "reverse iterator order");
      cursor.remove();
      check(base.size() == 1 && base.removeLast() == b, "iterator removal");
      empty(reverse);
      System.out.println("SET|duplicate=repositioned|identity=original|null=removed|iterator=write-through");
    }
  }

  private static final class Maps {
    static void run() {
      Object a = new Object(), b = new Object(), x = new Object(), y = new Object(), z = new Object();
      check(!((Object) new HashMap<>() instanceof SequencedMap<?,?>), "unordered map");
      LinkedHashMap<Object, Object> linked = new LinkedHashMap<>();
      SequencedMap<Object, Object> base = linked, reverse = linked.reversed();
      check(reverse.reversed() == base, "map reverse involution");
      check(base.firstEntry() == null && reverse.lastEntry() == null
              && base.pollFirstEntry() == null && reverse.pollLastEntry() == null, "empty map");
      linked.putLast(a, x);
      base.putLast(b, y);
      Map.Entry<Object, Object> snapshot = reverse.firstEntry();
      check(snapshot.getKey() == b && snapshot.getValue() == y, "snapshot");
      check(reverse.putLast(b, z) == y, "old value");
      order(base.sequencedKeySet(), b, a);
      check(snapshot.getValue() == y && base.get(b) == z, "detached entry");
      immutable(() -> snapshot.setValue(x));
      check(linked.putFirst(a, y) == x && reverse.putFirst(null, null) == null, "front updates");
      order(base.sequencedKeySet(), a, b, null);
      Map.Entry<Object,Object> nullable = reverse.firstEntry();
      check(nullable != null && nullable.getKey() == null && nullable.getValue() == null, "null snapshot");
      Map.Entry<Object,Object> removed = base.pollLastEntry();
      check(removed != null && removed.getKey() == null && !base.containsKey(null), "null polling");
      immutable(() -> removed.setValue(x));
      check(reverse.pollFirstEntry().getValue() == z && base.pollLastEntry().getValue() == y, "poll order");
      check(base.isEmpty() && reverse.firstEntry() == null, "empty after polling");
      System.out.println("MAP|reverse=live|snapshot=detached|null=preserved|poll=ordered");
    }
  }

  private static final class Views {
    static void run() {
      Object a = new Object(), b = new Object(), c = new Object(), x = new Object(), y = new Object();
      SequencedMap<Object, Object> base = new LinkedHashMap<>();
      SequencedSet<Object> keys = base.sequencedKeySet();
      SequencedCollection<Object> values = base.sequencedValues().reversed();
      SequencedSet<Map.Entry<Object,Object>> entries = base.sequencedEntrySet();
      base.put(a, x);
      base.put(b, y);
      base.put(c, x);
      order(keys.reversed(), c, b, a);
      check(values.remove(x) && !base.containsKey(c) && base.containsKey(a), "first duplicate in view order");
      Map.Entry<Object,Object> live = entries.reversed().getFirst();
      check(live.getKey() == b && live.setValue(x) == y && base.get(b) == x, "live entry");
      base.putFirst(c, y);
      order(values, x, x, y);
      immutable(() -> keys.addFirst(new Object()));
      immutable(() -> values.addLast(new Object()));
      immutable(() -> entries.add(Map.entry(a, x)));
      check(keys.removeFirst() == c && !base.containsKey(c), "key endpoint");
      check(entries.removeLast().getKey() == b && !base.containsKey(b), "entry endpoint");
      check(values.removeLast() == x && base.isEmpty(), "value endpoint");
      empty(keys);
      empty(values);
      empty(entries);
      System.out.println("VIEWS|keys=live|values=reverse-duplicate|entry=setValue|add=unsupported|empty=true");
    }
  }

  private static final class Readonly {
    static void run() {
      Object a = new Object(), b = new Object(), x = new Object(), y = new Object();
      List<Object> list = new ArrayList<>();
      SequencedCollection<Object> items = Collections.unmodifiableSequencedCollection(list).reversed();
      list.add(a);
      list.add(b);
      order(items, b, a);
      immutable(() -> items.removeLast());
      immutable(() -> items.addFirst(x));
      SequencedSet<Object> set = new LinkedHashSet<>();
      SequencedSet<Object> keys = Collections.unmodifiableSequencedSet(set);
      set.addLast(a);
      set.addFirst(b);
      order(keys.reversed(), a, b);
      immutable(() -> keys.addLast(b));
      immutable(() -> keys.reversed().removeFirst());
      SequencedMap<Object,Object> map = new LinkedHashMap<>();
      SequencedMap<Object,Object> view = Collections.unmodifiableSequencedMap(map);
      map.put(a, x);
      map.put(b, y);
      SequencedSet<Map.Entry<Object,Object>> entries = view.sequencedEntrySet();
      immutable(() -> view.putFirst(b, x));
      immutable(() -> view.reversed().pollLastEntry());
      immutable(() -> view.sequencedKeySet().remove(a));
      immutable(() -> view.sequencedValues().reversed().clear());
      immutable(() -> entries.getFirst().setValue(y));
      immutable(() -> entries.reversed().iterator().next().setValue(x));
      check(map.get(a) == x && map.get(b) == y, "read-only view leaked");
      map.putFirst(b, x);
      check(view.firstEntry().getKey() == b && entries.getFirst().getValue() == x, "stale read-only view");
      System.out.println("READONLY|live=3|mutations=10|entries=protected");
    }
  }

  public static void main(String[] args) {
    check(args.length == 1, "one group required");
    switch (args[0]) {
      case "list": Lists.run(); break;
      case "deque": Deques.run(); break;
      case "linked": Linked.run(); break;
      case "sorted": Sorted.run(); break;
      case "set": Sets.run(); break;
      case "map": Maps.run(); break;
      case "views": Views.run(); break;
      case "readonly": Readonly.run(); break;
      default: throw new IllegalArgumentException(args[0]);
    }
  }
}
