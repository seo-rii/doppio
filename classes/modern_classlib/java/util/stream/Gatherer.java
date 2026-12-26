package java.util.stream;

import java.util.Objects;
import java.util.function.BiConsumer;
import java.util.function.BinaryOperator;
import java.util.function.Supplier;

/** A reduction stage with independently initialized state for each traversal. */
@FunctionalInterface
public interface Gatherer<T, A, R> {
  default Supplier<A> initializer() { return defaultInitializer(); }
  Integrator<A, T, R> integrator();
  default BinaryOperator<A> combiner() { return defaultCombiner(); }
  default BiConsumer<A, Downstream<? super R>> finisher() { return defaultFinisher(); }

  default <RR> Gatherer<T, ?, RR> andThen(Gatherer<? super R, ?, ? extends RR> next) {
    return DoppioGatherer.compose(this, Objects.requireNonNull(next));
  }

  @FunctionalInterface
  interface Downstream<T> {
    boolean push(T element);
    default boolean isRejecting() { return false; }
  }

  @FunctionalInterface
  interface Integrator<A, T, R> {
    boolean integrate(A state, T element, Downstream<? super R> downstream);
    static <A, T, R> Integrator<A, T, R> of(Integrator<A, T, R> integrator) { return integrator; }
    static <A, T, R> Greedy<A, T, R> ofGreedy(Greedy<A, T, R> integrator) { return integrator; }
    @FunctionalInterface
    interface Greedy<A, T, R> extends Integrator<A, T, R> {}
  }

  @SuppressWarnings("unchecked")
  static <A> Supplier<A> defaultInitializer() {
    return (Supplier<A>) DoppioGatherer.INITIAL;
  }

  @SuppressWarnings("unchecked")
  static <A> BinaryOperator<A> defaultCombiner() {
    return (BinaryOperator<A>) DoppioGatherer.SEQUENTIAL;
  }

  @SuppressWarnings("unchecked")
  static <A, R> BiConsumer<A, Downstream<? super R>> defaultFinisher() {
    return (BiConsumer<A, Downstream<? super R>>) DoppioGatherer.FINISH;
  }

  static <T, R> Gatherer<T, Void, R> ofSequential(Integrator<Void, T, R> integrate) {
    return ofSequential(defaultInitializer(), integrate, defaultFinisher());
  }

  static <T, R> Gatherer<T, Void, R> ofSequential(Integrator<Void, T, R> integrate,
      BiConsumer<Void, Downstream<? super R>> finish) {
    return ofSequential(defaultInitializer(), integrate, finish);
  }

  static <T, A, R> Gatherer<T, A, R> ofSequential(Supplier<A> init, Integrator<A, T, R> integrate) {
    return ofSequential(init, integrate, defaultFinisher());
  }

  static <T, A, R> Gatherer<T, A, R> ofSequential(Supplier<A> init, Integrator<A, T, R> integrate,
      BiConsumer<A, Downstream<? super R>> finish) {
    return of(init, integrate, defaultCombiner(), finish);
  }

  static <T, R> Gatherer<T, Void, R> of(Integrator<Void, T, R> integrate) {
    return of(integrate, defaultFinisher());
  }

  static <T, R> Gatherer<T, Void, R> of(Integrator<Void, T, R> integrate,
      BiConsumer<Void, Downstream<? super R>> finish) {
    return of(defaultInitializer(), integrate, (left, right) -> null, finish);
  }

  static <T, A, R> Gatherer<T, A, R> of(Supplier<A> init, Integrator<A, T, R> integrate,
      BinaryOperator<A> combine, BiConsumer<A, Downstream<? super R>> finish) {
    return new DoppioGatherer<>(init, integrate, combine, finish);
  }
}

final class DoppioGatherer<T, A, R> implements Gatherer<T, A, R> {
  // These identities are observable. In particular the default combiner
  // marks a sequential stage and must never be invoked during traversal.
  static final Supplier<?> INITIAL = () -> null;
  static final BinaryOperator<?> SEQUENTIAL = (left, right) -> {
    throw new UnsupportedOperationException("This combiner cannot be used!");
  };
  static final BiConsumer<?, ?> FINISH = (state, out) -> {};
  private final Supplier<A> init;
  private final Integrator<A, T, R> integrate;
  private final BinaryOperator<A> combine;
  private final BiConsumer<A, Downstream<? super R>> finish;

  DoppioGatherer(Supplier<A> init, Integrator<A, T, R> integrate, BinaryOperator<A> combine,
      BiConsumer<A, Downstream<? super R>> finish) {
    this.init = Objects.requireNonNull(init);
    this.integrate = Objects.requireNonNull(integrate);
    this.combine = Objects.requireNonNull(combine);
    this.finish = Objects.requireNonNull(finish);
  }

  public Supplier<A> initializer() { return init; }
  public Integrator<A, T, R> integrator() { return integrate; }
  public BinaryOperator<A> combiner() { return combine; }
  public BiConsumer<A, Downstream<? super R>> finisher() { return finish; }

  static final class Pair<A, B> {
    final A left;
    final B right;
    boolean leftStopped, rightStopped;
    Pair(A left, B right) { this.left = left; this.right = right; }
  }

  private static <M, B, R> Downstream<M> link(Pair<?, B> pair, Integrator<B, ? super M, ? extends R> next,
      Downstream<? super R> target) {
    return new Downstream<M>() {
      public boolean isRejecting() { return pair.rightStopped || target.isRejecting(); }
      public boolean push(M item) {
        if (isRejecting()) return false;
        if (!next.integrate(pair.right, item, target)) pair.rightStopped = true;
        return !isRejecting();
      }
    };
  }

  static <T, A, M, B, R> Gatherer<T, ?, R> compose(Gatherer<T, A, M> first,
      Gatherer<? super M, B, ? extends R> second) {
    Supplier<A> initA = first.initializer();
    Supplier<B> initB = second.initializer();
    Integrator<A, T, M> a = first.integrator();
    Integrator<B, ? super M, ? extends R> b = second.integrator();
    BinaryOperator<A> left = first.combiner();
    BinaryOperator<B> right = second.combiner();
    BinaryOperator<Pair<A, B>> join = Gatherer.defaultCombiner();
    if (left != SEQUENTIAL && right != SEQUENTIAL) {
      join = (x, y) -> {
        if (x.leftStopped || x.rightStopped) return x;
        Pair<A, B> result = new Pair<>(left.apply(x.left, y.left), right.apply(x.right, y.right));
        result.leftStopped = y.leftStopped;
        result.rightStopped = y.rightStopped;
        return result;
      };
    }
    Integrator<Pair<A, B>, T, R> step = (pair, item, out) -> {
      if (pair.leftStopped || pair.rightStopped || out.isRejecting()) return false;
      pair.leftStopped = !a.integrate(pair.left, item, link(pair, b, out));
      return !pair.leftStopped && !pair.rightStopped && !out.isRejecting();
    };
    Integrator<Pair<A, B>, T, R> integrate = a instanceof Integrator.Greedy && b instanceof Integrator.Greedy
        ? Integrator.<Pair<A, B>, T, R>ofGreedy(step::integrate) : step;
    BiConsumer<Pair<A, B>, Downstream<? super R>> end = Gatherer.defaultFinisher();
    if (first.finisher() != FINISH || second.finisher() != FINISH) {
      end = (pair, out) -> {
        first.finisher().accept(pair.left, link(pair, b, out));
        second.finisher().accept(pair.right, out);
      };
    }
    return Gatherer.of(() -> new Pair<>(initA.get(), initB.get()), integrate, join, end);
  }
}
