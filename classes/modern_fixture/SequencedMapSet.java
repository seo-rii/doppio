package classes.modern_test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.NotSerializableException;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.util.Collections;
import java.util.ConcurrentModificationException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.SequencedMap;
import java.util.SequencedSet;
import java.util.Spliterator;
import java.util.TreeMap;

/** Map-backed set creation, live order, positional capabilities and persistence. */
public final class SequencedMapSet {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  private static void expect(Class<? extends RuntimeException> type, Runnable action) {
    try {
      action.run();
      throw new AssertionError(type);
    } catch (RuntimeException failure) {
      if (failure.getClass() != type) throw failure;
    }
  }

  private static void factory() throws Exception {
    var method = Collections.class.getMethod("newSequencedSetFromMap", SequencedMap.class);
    check(method.getReturnType() == SequencedSet.class && method.getTypeParameters().length == 1);
    expect(NullPointerException.class, () -> Collections.newSequencedSetFromMap(null));
    var map = new LinkedHashMap<String, Boolean>();
    map.put("key", false);
    expect(IllegalArgumentException.class, () -> Collections.newSequencedSetFromMap(map));
    check(map.size() == 1 && !map.get("key"));
    map.clear();
    var set = Collections.newSequencedSetFromMap(map);
    expect(NoSuchElementException.class, set::getFirst);
    expect(NoSuchElementException.class, set::getLast);
    expect(NoSuchElementException.class, set::removeFirst);
    expect(NoSuchElementException.class, set::removeLast);
    check(set.add(null) && !set.add(null) && set.getLast() == null);
    check(set.removeFirst() == null && set.isEmpty());
    System.out.println("FACTORY|generic=true|null=rejected|nonempty=unchanged|empty=4|nullKey=true");
  }

  private static void linked() {
    var set = Collections.newSequencedSetFromMap(new LinkedHashMap<String, Boolean>());
    var reverse = set.reversed();
    String original = new String("a");
    check(set.add(original) && set.add("b") && reverse.add("c"));
    check(set.toString().equals("[a, b, c]") && reverse.toString().equals("[c, b, a]"));
    check(!reverse.add(new String("a")) && set.getFirst() == original);
    reverse.addFirst(new String("a"));
    check(set.getLast() == original && reverse.getFirst() == original);
    set.addFirst("c");
    check(set.toString().equals("[c, b, a]"));
    reverse.addLast("d");
    check(set.toString().equals("[d, c, b, a]"));
    check(set.equals(reverse) && reverse.equals(set) && set.hashCode() == reverse.hashCode());
    check(reverse.reversed().toString().equals(set.toString()));
    for (var view : List.of(set, reverse))
      check(view.spliterator().hasCharacteristics(Spliterator.ORDERED | Spliterator.DISTINCT));
    var iterator = reverse.iterator();
    check(iterator.next() == original);
    iterator.remove();
    expect(IllegalStateException.class, iterator::remove);
    check(!set.contains("a") && iterator.next().equals("b"));
    set.addLast("d");
    expect(ConcurrentModificationException.class, iterator::next);
    check(reverse.removeLast().equals("c") && set.removeLast().equals("d"));
    check(set.size() == 1 && set.getFirst().equals("b"));
    reverse.clear();
    check(set.isEmpty());
    set.addAll(List.of("a", "b", "c", "d"));
    check(reverse.removeIf(item -> item.equals("d")));
    check(set.removeAll(List.of("b")));
    check(reverse.retainAll(List.of("a")));
    check(set.toString().equals("[a]"));
    System.out.println("LINKED|order=live|identity=true|reversed=true|ordered=2|iterator=fail-fast|bulk=3");
  }

  private static void policies() {
    var sorted = Collections.newSequencedSetFromMap(new TreeMap<Integer, Boolean>());
    sorted.addAll(List.of(2, 3, 1));
    check(sorted.getFirst() == 1 && sorted.reversed().getFirst() == 3);
    expect(UnsupportedOperationException.class, () -> sorted.addFirst(0));
    expect(UnsupportedOperationException.class, () -> sorted.reversed().addLast(0));
    check(sorted.removeLast() == 3 && sorted.reversed().removeLast() == 1 && sorted.size() == 1);
    var fixed = Collections.newSequencedSetFromMap(Collections.unmodifiableSequencedMap(
        new LinkedHashMap<String, Boolean>()));
    expect(UnsupportedOperationException.class, () -> fixed.add("x"));
    expect(UnsupportedOperationException.class, fixed::removeFirst);
    expect(UnsupportedOperationException.class, fixed.reversed()::removeLast);
    for (var view : List.of(fixed, fixed.reversed())) {
      expect(UnsupportedOperationException.class, () -> view.removeIf(item -> true));
      expect(UnsupportedOperationException.class, () -> view.removeAll(List.of()));
      expect(UnsupportedOperationException.class, () -> view.retainAll(List.of("x")));
    }
    System.out.println("POLICY|tree=ordered|positionRejected=2|unmodifiable=9");
  }

  private static byte[] bytes(Object value) throws Exception {
    var data = new ByteArrayOutputStream();
    try (var stream = new ObjectOutputStream(data)) { stream.writeObject(value); }
    return data.toByteArray();
  }

  @SuppressWarnings("unchecked")
  private static void serialization() throws Exception {
    var original = Collections.newSequencedSetFromMap(new LinkedHashMap<String, Boolean>());
    original.addAll(List.of("a", "b"));
    try (var in = new ObjectInputStream(new ByteArrayInputStream(bytes(original)))) {
      var restored = (SequencedSet<String>) in.readObject();
      check(restored != original && restored.equals(original));
      restored.reversed().addLast("c");
      check(restored.toString().equals("[c, a, b]") && original.size() == 2);
    }
    try {
      bytes(original.reversed());
      throw new AssertionError("reversed map view should not serialize");
    } catch (NotSerializableException expected) {}
    System.out.println("SERIAL|order=restored|independent=true|reverse=rejected");
  }

  public static void main(String[] args) throws Exception {
    factory();
    linked();
    policies();
    serialization();
  }
}
