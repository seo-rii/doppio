package classes.modern_test;

import java.util.List;
import java.util.stream.Gatherer;
import java.util.stream.Gatherers;
import java.util.stream.Stream;

/** Java 25 only. The Java 21 driver has no symbolic references to this API. */
public final class GathererContracts {
  private static void check(boolean ok, String detail) {
    if (!ok) throw new AssertionError(detail);
  }

  private static void builtins() {
    List<List<Integer>> fixed = Stream.of(1, 2, 3, 4, 5).gather(Gatherers.windowFixed(3)).toList();
    check(fixed.equals(List.of(List.of(1, 2, 3), List.of(4, 5))), "fixed tail");
    try {
      fixed.get(0).add(6);
      throw new AssertionError("mutable window");
    } catch (UnsupportedOperationException expected) {}
    check(Stream.of(1, 2).gather(Gatherers.windowSliding(3)).toList()
        .equals(List.of(List.of(1, 2))), "short sliding window");
    check(Stream.of(1, 2, 3, 4).gather(Gatherers.windowSliding(3)).toList()
        .equals(List.of(List.of(1, 2, 3), List.of(2, 3, 4))), "sliding tail");
    check(Stream.<Integer>empty().gather(Gatherers.fold(() -> 7, Integer::sum)).toList()
        .equals(List.of(7)), "empty fold");
    Gatherer<Integer, ?, Integer> prefix = Gatherers.scan(() -> 0, Integer::sum);
    check(Stream.of(1, 2, 3).gather(prefix.andThen(Gatherers.windowFixed(2))).toList()
        .equals(List.of(List.of(1, 3), List.of(6))), "composition or finish order");
    try {
      Gatherers.windowFixed(0);
      throw new AssertionError("zero window accepted");
    } catch (IllegalArgumentException expected) {}
    System.out.println("BUILTINS|fixed=3,2|sliding=2|emptyFold=7|composed=1,3,6|immutable=true");
  }

  private static void lifecycle() {
    int[] started = {0}, hit = {0}, ended = {0}, closed = {0};
    Gatherer<Integer, int[], Integer> firstTwo = Gatherer.ofSequential(
        () -> { started[0]++; return new int[2]; },
        (state, value, downstream) -> {
          hit[0]++;
          state[0] += value;
          return downstream.push(value) && ++state[1] < 2;
        },
        (state, downstream) -> { ended[0]++; downstream.push(state[0]); });
    Stream<Integer> source = Stream.of(4, 7, 9).onClose(() -> closed[0]++);
    try (Stream<Integer> result = source.gather(firstTwo)) {
      check(started[0] == 0 && hit[0] == 0 && ended[0] == 0, "eager integration");
      check(result.toList().equals(List.of(4, 7, 11)), "integrator stop and final emission");
    }
    check(closed[0] == 1 && started[0] == 1 && hit[0] == 2 && ended[0] == 1, "lifecycle effects");
    check(Stream.of(8).gather(firstTwo).toList().equals(List.of(8, 8)), "state leaked across reductions");
    check(started[0] == 2 && hit[0] == 3 && ended[0] == 2, "reuse effects");
    IllegalStateException expected = new IllegalStateException("integration failed");
    Gatherer<Integer, Void, Integer> failing = Gatherer.ofSequential(
        (state, value, downstream) -> { throw expected; },
        (state, downstream) -> { throw new AssertionError("finish on integration error"); });
    try {
      Stream.of(1).gather(failing).toList();
      throw new AssertionError("integration failure lost");
    } catch (IllegalStateException actual) {
      check(actual == expected, "exception identity");
    }
    System.out.println("LIFECYCLE|initialize=2|integrate=3|finish=2|close=1|failure=identical");
  }

  public static void main(String[] args) {
    if (args.length != 1) throw new IllegalArgumentException("one group required");
    switch (args[0]) {
      case "builtins": builtins(); break;
      case "lifecycle": lifecycle(); break;
      default: throw new IllegalArgumentException(args[0]);
    }
  }
}
