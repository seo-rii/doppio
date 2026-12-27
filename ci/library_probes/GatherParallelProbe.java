package classes.modern_test;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Gatherer;
import java.util.stream.Gatherers;
import java.util.stream.IntStream;
import java.util.stream.Stream;

public final class GatherParallelProbe {
  static void check(boolean condition) { if (!condition) throw new AssertionError(); }

  public static void main(String[] args) {
    AtomicInteger initial = new AtomicInteger(), joins = new AtomicInteger(), ends = new AtomicInteger();
    AtomicInteger visits = new AtomicInteger(), closes = new AtomicInteger();
    Gatherer<Integer, int[], Integer> sums = Gatherer.of(
        () -> { initial.incrementAndGet(); return new int[1]; },
        Gatherer.Integrator.ofGreedy((state, n, out) -> {
          visits.incrementAndGet();
          state[0] += n;
          return out.push(n * 2);
        }),
        (x, y) -> { joins.incrementAndGet(); return new int[]{x[0] + y[0]}; },
        (state, out) -> { ends.incrementAndGet(); out.push(state[0]); });
    try (Stream<Integer> result = IntStream.rangeClosed(1, 64).boxed().parallel()
        .onClose(closes::incrementAndGet).gather(sums)) {
      check(result.isParallel() && visits.get() == 0);
      List<Integer> values = result.toList();
      check(values.size() == 65 && values.get(64) == 2080);
      for (int i = 0; i < 64; i++) check(values.get(i) == (i + 1) * 2);
      check(visits.get() == 64 && ends.get() == 1 && closes.get() == 0);
      check(joins.get() > 0 && initial.get() == joins.get() + 1);
    }
    check(closes.get() == 1);
    int before = joins.get();
    check(Stream.of(1, 2, 3, 4).parallel().gather(sums).sequential().toList()
        .equals(List.of(2, 4, 6, 8, 10)));
    check(joins.get() == before);
    check(Stream.of(1, 2, 3, 4).parallel().gather(Gatherers.scan(() -> 0, Integer::sum))
        .toList().equals(List.of(1, 3, 6, 10)));
    Gatherer<Integer, Void, Integer> plus = Gatherer.of((s, n, out) -> out.push(n + 1));
    check(Stream.of(1, 2, 3, 4).parallel().gather(plus.andThen(plus)).toList().equals(List.of(3, 4, 5, 6)));
    check(IntStream.range(0, 32).boxed().parallel().gather(plus).limit(2).toList().equals(List.of(1, 2)));
    Gatherer<Integer, Void, Integer> failed = Gatherer.of((s, n, out) -> {
      if (n == 31) throw new IllegalArgumentException("suffix");
      return out.push(n);
    });
    try {
      IntStream.range(0, 32).boxed().parallel().gather(failed).toList();
      throw new AssertionError();
    } catch (IllegalArgumentException expected) { }
    System.out.println("parallel: split ordered combined finished sequential composed limited failure closed");
  }
}
