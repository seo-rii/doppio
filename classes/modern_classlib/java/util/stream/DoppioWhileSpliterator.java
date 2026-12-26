package java.util.stream;

import java.util.Comparator;
import java.util.Iterator;
import java.util.Objects;
import java.util.PrimitiveIterator;
import java.util.Spliterator;
import java.util.Spliterators;
import java.util.function.Consumer;
import java.util.function.DoubleConsumer;
import java.util.function.DoublePredicate;
import java.util.function.IntConsumer;
import java.util.function.IntPredicate;
import java.util.function.LongConsumer;
import java.util.function.LongPredicate;
import java.util.function.Predicate;

/** Prefix operations have a single boundary. Never split or prefetch past it. */
abstract class DoppioWhileSpliterator<T> {
  private final Spliterator<T> source;
  private final int flags;
  final boolean taking;
  boolean testing = true;

  DoppioWhileSpliterator(Spliterator<T> source, boolean taking) {
    this.source = source;
    this.taking = taking;
    int retained = source.characteristics() & (Spliterator.ORDERED | Spliterator.DISTINCT);
    if ((retained & Spliterator.ORDERED) != 0 && source.hasCharacteristics(Spliterator.SORTED)
        && source.getComparator() == null) retained |= Spliterator.SORTED;
    this.flags = retained;
  }

  public final int characteristics() { return flags; }
  public final long estimateSize() { return source.estimateSize(); }
  public final Comparator<? super T> getComparator() {
    if ((flags & Spliterator.SORTED) == 0) throw new IllegalStateException();
    return null;
  }

  static final class OfRef<T> extends DoppioWhileSpliterator<T> implements Spliterator<T> {
    private final Iterator<T> input;
    private final Predicate<? super T> predicate;

    OfRef(Spliterator<T> source, Predicate<? super T> predicate, boolean taking) {
      super(source, taking);
      input = Spliterators.iterator(source);
      this.predicate = predicate;
    }

    public Spliterator<T> trySplit() { return null; }
    public boolean tryAdvance(Consumer<? super T> action) {
      Objects.requireNonNull(action);
      if (taking && !testing) return false;
      while (input.hasNext()) {
        T value = input.next();
        if (testing && !predicate.test(value)) testing = false;
        if (testing == taking) {
          action.accept(value);
          return true;
        }
        if (taking) return false;
      }
      return false;
    }
  }

  static final class OfInt extends DoppioWhileSpliterator<Integer> implements Spliterator.OfInt {
    private final PrimitiveIterator.OfInt input;
    private final IntPredicate predicate;

    OfInt(Spliterator.OfInt source, IntPredicate predicate, boolean taking) {
      super(source, taking);
      input = Spliterators.iterator(source);
      this.predicate = predicate;
    }

    public Spliterator.OfInt trySplit() { return null; }
    public boolean tryAdvance(IntConsumer action) {
      Objects.requireNonNull(action);
      if (taking && !testing) return false;
      while (input.hasNext()) {
        int value = input.nextInt();
        if (testing && !predicate.test(value)) testing = false;
        if (testing == taking) {
          action.accept(value);
          return true;
        }
        if (taking) return false;
      }
      return false;
    }
  }

  static final class OfLong extends DoppioWhileSpliterator<Long> implements Spliterator.OfLong {
    private final PrimitiveIterator.OfLong input;
    private final LongPredicate predicate;

    OfLong(Spliterator.OfLong source, LongPredicate predicate, boolean taking) {
      super(source, taking);
      input = Spliterators.iterator(source);
      this.predicate = predicate;
    }

    public Spliterator.OfLong trySplit() { return null; }
    public boolean tryAdvance(LongConsumer action) {
      Objects.requireNonNull(action);
      if (taking && !testing) return false;
      while (input.hasNext()) {
        long value = input.nextLong();
        if (testing && !predicate.test(value)) testing = false;
        if (testing == taking) {
          action.accept(value);
          return true;
        }
        if (taking) return false;
      }
      return false;
    }
  }

  static final class OfDouble extends DoppioWhileSpliterator<Double> implements Spliterator.OfDouble {
    private final PrimitiveIterator.OfDouble input;
    private final DoublePredicate predicate;

    OfDouble(Spliterator.OfDouble source, DoublePredicate predicate, boolean taking) {
      super(source, taking);
      input = Spliterators.iterator(source);
      this.predicate = predicate;
    }

    public Spliterator.OfDouble trySplit() { return null; }
    public boolean tryAdvance(DoubleConsumer action) {
      Objects.requireNonNull(action);
      if (taking && !testing) return false;
      while (input.hasNext()) {
        double value = input.nextDouble();
        if (testing && !predicate.test(value)) testing = false;
        if (testing == taking) {
          action.accept(value);
          return true;
        }
        if (taking) return false;
      }
      return false;
    }
  }
}
