package classes.modern_test;

import java.io.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

import static java.io.ObjectInputFilter.Status.*;

public final class CollectionFilters {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  private static byte[] serialize(Object value) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ObjectOutputStream out = new ObjectOutputStream(bytes)) {
      out.writeObject(value);
    }
    return bytes.toByteArray();
  }

  private static Object read(byte[] bytes, ObjectInputFilter policy, List<String> events) throws Exception {
    try (ObjectInputStream in = new ObjectInputStream(new ByteArrayInputStream(bytes))) {
      in.setObjectInputFilter(info -> {
        Class<?> type = info.serialClass();
        events.add((type == null ? "-" : type.getName()) + "/" + info.arrayLength() + "/" +
            info.depth() + "/" + info.references() + "/" + info.streamBytes());
        return policy.checkInput(info);
      });
      return in.readObject();
    }
  }

  private static List<String> reject(byte[] bytes, ObjectInputFilter policy, String status, Throwable cause)
      throws Exception {
    List<String> events = new ArrayList<>();
    try {
      read(bytes, policy, events);
      throw new AssertionError("expected rejection after " + events);
    } catch (InvalidClassException failure) {
      check(failure.getMessage().equals("filter status: " + status));
      check(failure.getCause() == cause);
    }
    return events;
  }

  private static void verifyCopy(Object source, Object copy) {
    check(source != copy && source.getClass() == copy.getClass());
    if (source instanceof Map) {
      // Deserialized identity-map keys are fresh objects. Compare their string values.
      check(new HashMap<>((Map<?, ?>) source).equals(new HashMap<>((Map<?, ?>) copy)));
    } else {
      Collection<?> expected = (Collection<?>) source;
      Collection<?> actual = (Collection<?>) copy;
      check(actual.size() == expected.size() && actual.containsAll(expected));
    }
  }

  private static void probe(Object source, int length) throws Exception {
    byte[] bytes = serialize(source);
    List<String> events = new ArrayList<>();
    ObjectInputFilter boundary = ObjectInputFilter.Config.createFilter("maxarray=" + Math.max(0, length));
    verifyCopy(source, read(bytes, boundary, events));

    // A size limit accepts length zero. Use a callback to veto that case.
    // A length of -1 here means the collection needs no array check.
    ObjectInputFilter veto = info -> info.arrayLength() >= 0 ? REJECTED : UNDECIDED;
    String result;
    if (length < 0) {
      List<String> again = new ArrayList<>();
      verifyCopy(source, read(bytes, veto, again));
      check(again.equals(events));
      result = "no-array";
    } else {
      ObjectInputFilter below = length == 0 ? veto :
          ObjectInputFilter.Config.createFilter("maxarray=" + (length - 1));
      List<String> rejected = reject(bytes, below, "REJECTED", null);
      if (!rejected.equals(events)) throw new AssertionError("callback order changed " + rejected + " vs " + events);
      result = length == 0 ? "veto-zero" : "below-limit-rejected";
    }
    System.out.println(source.getClass().getSimpleName() + "|" + bytes.length + "|" +
        String.join("|", events) + "|" + result);
  }

  private static void nested(List<String> values) throws Exception {
    ArrayList<String> shared = new ArrayList<>(values);
    byte[] bytes = serialize(new Object[]{shared, shared});
    List<String> events = new ArrayList<>();
    Object[] copy = (Object[]) read(bytes, info -> ALLOWED, events);
    check(copy.length == 2 && copy[0] == copy[1] && shared.equals(copy[0]));
    List<String> stop = reject(bytes, ObjectInputFilter.Config.createFilter("maxarray=2"), "REJECTED", null);
    check(stop.equals(events.subList(0, events.size() - 1)));
    System.out.println("nested|shared|" + String.join("|", events));
  }

  private static void callbackFailures(List<String> values) throws Exception {
    byte[] bytes = serialize(new ArrayList<>(values));
    IllegalArgumentException reason = new IllegalArgumentException("sample");
    List<String> missing = reject(bytes, info -> info.arrayLength() < 0 ? ALLOWED : null, "null", null);
    List<String> thrown = reject(bytes, info -> {
      if (info.arrayLength() >= 0) throw reason;
      return ALLOWED;
    }, "REJECTED", reason);
    check(missing.equals(thrown) && thrown.size() == 2);
    System.out.println("internal-array|null-status|exception-cause");
  }

  public static void main(String[] args) throws Exception {
    List<String> values = Arrays.asList("one", "two", "three");
    Map<String, String> entries = new HashMap<>();
    entries.put("a", "b");
    entries.put("x", "z");
    Properties properties = new Properties();
    properties.putAll(entries);

    probe(new ArrayList<>(values), 3);
    probe(new ArrayDeque<>(values), 4);
    probe(new PriorityQueue<>(values), 3);
    probe(new CopyOnWriteArrayList<>(values), 3);
    probe(new HashSet<>(values), 4);
    probe(new LinkedHashSet<>(values), 4);
    probe(new HashMap<>(entries), 16);
    probe(new LinkedHashMap<>(entries), 16);
    probe(new Hashtable<>(entries), 5);
    probe(properties, 2);
    probe(new IdentityHashMap<>(entries), 8);

    probe(new ArrayList<>(), -1);
    probe(new ArrayDeque<>(), 1);
    probe(new PriorityQueue<>(), 0);
    probe(new CopyOnWriteArrayList<>(), 0);
    probe(new HashSet<>(), 1);
    probe(new LinkedHashSet<>(), 1);
    probe(new HashMap<>(), -1);
    probe(new LinkedHashMap<>(), -1);
    probe(new Hashtable<>(), 3);
    probe(new Properties(), 1);
    probe(new IdentityHashMap<>(), 8);

    // A sparse source table exercises reconstruction from the entry count.
    Map<String, String> many = new HashMap<>(128);
    for (int i = 0; i < 13; i++) many.put("k" + i, "v" + i);
    Properties moreProperties = new Properties();
    moreProperties.putAll(many);
    probe(many, 32);
    probe(new HashSet<>(many.keySet()), 32);
    probe(new Hashtable<>(many), 21);
    probe(moreProperties, 32);
    probe(new IdentityHashMap<>(many), 64);

    nested(values);
    callbackFailures(values);
  }
}
