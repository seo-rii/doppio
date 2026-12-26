package java.util.stream;

import java.lang.Thread$DoppioBuilders;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.function.Supplier;

public final class Gatherers {
  private Gatherers() {}

  public static <TR> Gatherer<TR, ?, List<TR>> windowFixed(int windowSize) {
    return window(windowSize, false);
  }

  public static <TR> Gatherer<TR, ?, List<TR>> windowSliding(int windowSize) {
    return window(windowSize, true);
  }

  private static final class Window<T> {
    final ArrayList<T> items = new ArrayList<>();
    boolean emitted;
    List<T> snapshot() {
      // Unlike List.copyOf, stream windows permit null elements.
      return Collections.unmodifiableList(new ArrayList<>(items));
    }
  }

  private static <T> Gatherer<T, Window<T>, List<T>> window(int size, boolean sliding) {
    if (size <= 0) throw new IllegalArgumentException("'windowSize' must be greater than zero");
    Gatherer.Integrator.Greedy<Window<T>, T, List<T>> step = (state, item, out) -> {
      state.items.add(item);
      if (state.items.size() < size) return true;
      state.emitted = true;
      List<T> ready = state.snapshot();
      if (sliding) state.items.remove(0);
      else state.items.clear();
      return out.push(ready);
    };
    return Gatherer.ofSequential(Window::new, step, (state, out) -> {
      if (!out.isRejecting() && !state.items.isEmpty() && (!sliding || !state.emitted)) {
        out.push(state.snapshot());
      }
    });
  }

  private static final class Cell<R> {
    R value;
    Cell(R value) { this.value = value; }
  }

  public static <T, R> Gatherer<T, ?, R> fold(Supplier<R> initial,
      BiFunction<? super R, ? super T, ? extends R> folder) {
    Objects.requireNonNull(initial);
    Objects.requireNonNull(folder);
    Gatherer.Integrator.Greedy<Cell<R>, T, R> step = (state, item, out) -> {
      state.value = folder.apply(state.value, item);
      return true;
    };
    return Gatherer.ofSequential(() -> new Cell<>(initial.get()), step, (state, out) -> {
      if (!out.isRejecting()) out.push(state.value);
    });
  }

  public static <T, R> Gatherer<T, ?, R> scan(Supplier<R> initial,
      BiFunction<? super R, ? super T, ? extends R> scanner) {
    Objects.requireNonNull(initial);
    Objects.requireNonNull(scanner);
    Gatherer.Integrator.Greedy<Cell<R>, T, R> step = (state, item, out) -> {
      state.value = scanner.apply(state.value, item);
      return out.push(state.value);
    };
    return Gatherer.ofSequential(() -> new Cell<>(initial.get()), step);
  }

  /** Bounded virtual tasks. Only the consuming thread emits elements, in input order. */
  private static final class Pending<R> {
    final ArrayDeque<FutureTask<R>> tasks = new ArrayDeque<>();

    void cancelAll() {
      while (!tasks.isEmpty()) tasks.removeFirst().cancel(true);
    }

    R awaitFirst() {
      FutureTask<R> head = tasks.removeFirst();
      boolean interrupted = false;
      try {
        for (;;) {
          try {
            return head.get();
          } catch (InterruptedException ignored) {
            interrupted = true;
          } catch (ExecutionException failed) {
            Throwable cause = failed.getCause();
            if (cause instanceof RuntimeException) throw (RuntimeException) cause;
            if (cause instanceof Error) throw (Error) cause;
            throw new RuntimeException(cause);
          }
        }
      } finally {
        if (interrupted) Thread.currentThread().interrupt();
      }
    }

    boolean emit(Gatherer.Downstream<? super R> out) {
      boolean more = false;
      try {
        more = !out.isRejecting() && out.push(awaitFirst());
        return more;
      } finally {
        if (!more) cancelAll();
      }
    }
  }

  public static <T, R> Gatherer<T, ?, R> mapConcurrent(int maxConcurrency,
      Function<? super T, ? extends R> mapper) {
    if (maxConcurrency <= 0) throw new IllegalArgumentException("'maxConcurrency' must be greater than 0");
    Objects.requireNonNull(mapper, "'mapper' must not be null");
    Gatherer.Integrator.Greedy<Pending<R>, T, R> step = (state, item, out) -> {
      if (out.isRejecting()) {
        state.cancelAll();
        return false;
      }
      FutureTask<R> task = new FutureTask<>(() -> mapper.apply(item));
      state.tasks.addLast(task);
      try {
        Thread$DoppioBuilders.startVirtualThread(task);
      } catch (RuntimeException | Error failure) {
        state.cancelAll();
        throw failure;
      }
      return state.tasks.size() < maxConcurrency || state.emit(out);
    };
    return Gatherer.ofSequential(Pending::new, step, (state, out) -> {
      while (!state.tasks.isEmpty()) if (!state.emit(out)) break;
    });
  }

  /** The stream may close without running a finisher, including on an upstream failure. */
  static void cancel(Object state) {
    if (state instanceof Pending) {
      ((Pending<?>) state).cancelAll();
    } else if (state instanceof DoppioGatherer.Pair) {
      DoppioGatherer.Pair<?, ?> pair = (DoppioGatherer.Pair<?, ?>) state;
      cancel(pair.left);
      cancel(pair.right);
    }
  }
}
