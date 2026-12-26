package classes.modern_test;

import java.util.*;
import java.util.concurrent.ConcurrentMap;
import java.util.stream.*;

/** One original javac input for 21 and 25. Each group can run in a fresh VM. */
public final class StreamContracts {
  private static void check(boolean ok, String detail) {
    if (!ok) throw new AssertionError(detail);
  }

  private static void pipeline() {
    String a = new String("a"), b = new String("b"), other = new String("a");
    List<String> base = new ArrayList<>();
    base.add(a);
    base.add(b);
    List<String> reversed = base.reversed();
    base.add(other);
    List<String> items = reversed.stream().distinct().sorted().toList();
    check(items.size() == 2 && items.get(0) == other && items.get(1) == b, "stable representative or sort");
    try {
      items.add("c");
      throw new AssertionError("mutable terminal result");
    } catch (UnsupportedOperationException expected) {}
    List<String> expanded = reversed.stream().<String>mapMulti((item, out) -> {
      if (item != b) { out.accept(item); out.accept(null); }
    }).toList();
    check(expanded.size() == 4 && expanded.get(0) == other && expanded.get(2) == a &&
        expanded.get(1) == null && expanded.get(3) == null, "order, reference or null changed");
    Set<Integer> unordered = Stream.of(3, 1, 3, 2).unordered().distinct().collect(Collectors.toSet());
    check(unordered.equals(Set.of(1, 2, 3)), "unordered membership");
    System.out.println("PIPELINE|reverse=live|distinct=first|mapMulti=4|null=2|frozen=true|unordered=3");
  }

  private static void shortCircuit() {
    List<Integer> visited = new ArrayList<>();
    Stream<Integer> source = Stream.iterate(1, i -> i <= 10, i -> i + 1).peek(visited::add);
    Stream<Integer> derived = source.dropWhile(i -> i < 3).takeWhile(i -> i < 9);
    check(visited.isEmpty(), "consumed an element during assembly");
    check(derived.anyMatch(i -> i == 5), "short-circuit answer");
    check(visited.equals(List.of(1, 2, 3, 4, 5)), "ordered prefix");
    try {
      derived.findFirst();
      throw new AssertionError("second terminal accepted");
    } catch (IllegalStateException expected) {}
    int[] calls = {0};
    int sum = IntStream.range(1, 10).takeWhile(i -> { calls[0]++; return true; }).limit(0).sum();
    check(sum == 0 && calls[0] == 0, "limit zero");
    System.out.println("SHORT|prefix=5|result=true|limit0=0|reuse=rejected");
  }

  private static void close() {
    IllegalStateException failure = new IllegalStateException("action");
    IllegalArgumentException nested = new IllegalArgumentException("inner");
    ArithmeticException outer = new ArithmeticException("outer");
    List<Integer> order = new ArrayList<>();
    Stream<Integer> source = Stream.of(1, 2).onClose(() -> { order.add(2); throw outer; });
    try (Stream<Integer> work = source.flatMap(i ->
        Stream.of(i).onClose(() -> { order.add(1); throw nested; }))) {
      work.forEach(i -> { throw failure; });
      throw new AssertionError("swallowed failure");
    } catch (IllegalStateException observed) {
      Throwable[] suppressed = observed.getSuppressed();
      check(observed == failure && suppressed.length == 2 && suppressed[0] == nested &&
            suppressed[1] == outer, "failure identity or suppression order");
    }
    source.close();
    check(order.equals(List.of(1, 2)), "nested close order or repetition");
    int[] closed = {0};
    try (Stream<String> input = Stream.of("a", "b").onClose(() -> closed[0]++)) {
      check(input.findFirst().get().equals("a") && closed[0] == 0, "terminal forced close");
    }
    check(closed[0] == 1, "missing outer close");
    System.out.println("CLOSE|primary=identical|suppressed=inner,outer|nested=once|terminal=kept-open");
  }

  private static <A> String merge(Collector<String, A, String> collector) {
    A first = collector.supplier().get(), second = collector.supplier().get();
    check(first != second, "shared accumulation state");
    collector.accumulator().accept(first, "a");
    collector.accumulator().accept(second, "bb");
    return collector.finisher().apply(collector.combiner().apply(first, second));
  }

  private static void collector() {
    int[] finishes = {0}, closes = {0};
    Collector<String, ?, String> paired = Collectors.teeing(
        Collectors.joining(","), Collectors.summingInt(String::length),
        (values, sum) -> { finishes[0]++; return values + "/" + sum; });
    check(merge(paired).equals("a,bb/3") && finishes[0] == 1, "combination or merger count");
    Map<Integer, String> groups = Stream.of("a", "bb", "c", "xyz").collect(
        Collectors.groupingBy(String::length, LinkedHashMap::new,
          Collectors.filtering(s -> s.length() < 3, Collectors.flatMapping(
            s -> s.equals("c") ? null : Stream.of(s, s).onClose(() -> closes[0]++), paired))));
    check(new ArrayList<>(groups.keySet()).equals(List.of(1, 2, 3)), "group order or missing empty group");
    check("a,a/2".equals(groups.get(1)) && "bb,bb/4".equals(groups.get(2)) &&
        "/0".equals(groups.get(3)) && finishes[0] == 4 && closes[0] == 2, "downstream effects");
    System.out.println("COLLECTOR|combiner=ordered|groups=3|filtered=empty|finished=4|closed=2");
  }

  private static void characteristics() {
    Collector<String, ?, ConcurrentMap<String, Integer>> concurrent =
        Collectors.toConcurrentMap(s -> s, s -> 1, Integer::sum);
    Collector<String, ?, Integer> paired = Collectors.teeing(concurrent, concurrent,
        (left, right) -> left.get("a") + right.get("b"));
    check(paired.characteristics().equals(Set.of(Collector.Characteristics.CONCURRENT,
        Collector.Characteristics.UNORDERED)), "teeing lost the shared concurrent characteristic");
    check(Stream.of("a", "b", "a").collect(paired) == 3, "concurrent downstream values");
    check(Collectors.teeing(concurrent, Collectors.toList(), (a, b) -> b).characteristics().isEmpty(),
        "teeing propagated one-sided characteristics");
    System.out.println("CHARACTERISTICS|common=CONCURRENT,UNORDERED|mixed=empty|identity=false|sum=3");
  }

  private static void splitting() {
    Spliterator<Integer> concatenated = Stream.concat(Stream.of(1, 2), Stream.of(3, 4)).spliterator();
    check(concatenated.hasCharacteristics(Spliterator.ORDERED | Spliterator.SIZED | Spliterator.SUBSIZED)
        && concatenated.getExactSizeIfKnown() == 4, "sized concat");
    check(!Stream.of(1, 2, 3).unordered().takeWhile(i -> i < 3).spliterator()
        .hasCharacteristics(Spliterator.ORDERED), "takeWhile invented order");
    check(!Stream.of(1, 2, 3).unordered().dropWhile(i -> i < 3).spliterator()
        .hasCharacteristics(Spliterator.ORDERED), "dropWhile invented order");
    System.out.println("SPLITTING|concat=4|subsized=true|unordered=preserved");
  }

  private static void parallel() {
    List<Integer> ordered = IntStream.range(0, 64).parallel().map(i -> 63 - i).boxed()
        .filter(i -> i % 2 == 0).collect(Collectors.toList());
    check(ordered.size() == 32, "lost parallel output");
    for (int i = 0; i < ordered.size(); i++) check(ordered.get(i) == 62 - 2 * i, "encounter order");
    check(IntStream.range(1, 64).parallel().filter(i -> i % 7 == 0).findFirst().getAsInt() == 7,
        "parallel findFirst");
    System.out.println("PARALLEL|even=32|ordered=true|first=7");
  }

  public static void main(String[] args) {
    if (args.length != 1) throw new IllegalArgumentException("one group required");
    switch (args[0]) {
      case "pipeline": pipeline(); break;
      case "shortcircuit": shortCircuit(); break;
      case "close": close(); break;
      case "collector": collector(); break;
      case "characteristics": characteristics(); break;
      case "splitting": splitting(); break;
      case "parallel": parallel(); break;
      default: throw new IllegalArgumentException(args[0]);
    }
  }
}
