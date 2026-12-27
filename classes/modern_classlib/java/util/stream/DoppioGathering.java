package java.util.stream;

import java.lang.Thread$DoppioBuilders;
import java.util.ArrayList;
import java.util.Objects;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.Spliterator;
import java.util.function.Consumer;

/**
 * Preserve encounter order and downstream cancellation. Sequential gatherers
 * and unknown-sized sources always use one state and traverse on demand.
 */
final class DoppioGathering<T,A,R> extends ReferencePipeline.StatelessOp<T,R> {
  private final Gatherer<? super T,A,R> gatherer;
  private final Input<T> input;

  static <T,A,R> Stream<R> attach(Stream<T> source, Gatherer<? super T,A,R> gatherer) {
    Objects.requireNonNull(gatherer);
    boolean parallel = source.isParallel();
    Input<T> input = new Input<>(source.spliterator());
    Stream<T> head = StreamSupport.stream(input, parallel);
    return new DoppioGathering<T,A,R>((AbstractPipeline<?,T,?>) head, input, gatherer)
        .onClose(() -> {
          try { input.release(); }
          finally { source.close(); }
        });
  }

  private DoppioGathering(AbstractPipeline<?,T,?> head, Input<T> input, Gatherer<? super T,A,R> gatherer) {
    super(head, StreamShape.REFERENCE, StreamOpFlag.NOT_SIZED | StreamOpFlag.NOT_SORTED |
        StreamOpFlag.NOT_DISTINCT | StreamOpFlag.IS_SHORT_CIRCUIT);
    this.gatherer = gatherer;
    this.input = input;
  }

  // A finite, evenly splittable parallel source can integrate its suffix
  // independently. Keep the terminal sink confined to the encounter thread.
  // The wrapper itself must not split: exactly one sink runs the finisher.
  private static final class Tail<T,A,R> implements Gatherer.Downstream<R> {
    final ArrayList<R> values = new ArrayList<>();
    final FutureTask<A> task;
    volatile boolean cancelled;
    private boolean stopped;

    Tail(Spliterator<T> source, Gatherer<? super T,A,R> gatherer) {
      task = new FutureTask<>(() -> {
        A state = gatherer.initializer().get();
        Gatherer.Integrator<A,? super T,R> step = gatherer.integrator();
        Consumer<T> accept = item -> stopped = !step.integrate(state, item, this);
        while (!cancelled && !stopped && source.tryAdvance(accept)) { }
        return state;
      });
    }

    public boolean push(R value) {
      if (isRejecting()) return false;
      values.add(value);
      return true;
    }
    public boolean isRejecting() { return cancelled || stopped; }
    void cancel() {
      cancelled = true;
      task.cancel(true);
    }

    A await() {
      boolean interrupted = false;
      try {
        for (;;) {
          try { return task.get(); }
          catch (InterruptedException retry) { interrupted = true; }
          catch (ExecutionException failed) {
            Throwable cause = failed.getCause();
            if (cause instanceof RuntimeException) throw (RuntimeException)cause;
            if (cause instanceof Error) throw (Error)cause;
            throw new RuntimeException(cause);
          }
        }
      } finally {
        if (interrupted) Thread.currentThread().interrupt();
      }
    }
  }

  private static final class Input<T> implements Spliterator<T> {
    private Spliterator<T> source;
    Tail<?,?,?> pending;
    Object state;
    Input(Spliterator<T> source) { this.source = source; }
    public Spliterator<T> trySplit() { return null; }
    public long estimateSize() { return source.estimateSize(); }
    public int characteristics() { return source.characteristics() & ORDERED; }
    public boolean tryAdvance(Consumer<? super T> action) {
      try {
        return source.tryAdvance(action);
      } catch (Throwable failure) {
        release();
        throw failure;
      }
    }
    void release() {
      Tail<?,?,?> running = pending;
      pending = null;
      if (running != null) running.cancel();
      Object previous = state;
      state = null;
      if (previous != null) Gatherers.cancel(previous);
    }
  }

  @Override Sink<T> opWrapSink(int flags, Sink<R> target) {
    return new Sink.ChainedReference<T,R>(target) {
      private A state;
      private Tail<T,A,R> tail;
      private boolean stopped;
      private final Gatherer.Integrator<A,? super T,R> integrator = gatherer.integrator();
      private final Gatherer.Downstream<R> output = new Gatherer.Downstream<R>() {
        public boolean isRejecting() { return target.cancellationRequested(); }
        public boolean push(R element) {
          if (isRejecting()) return false;
          target.accept(element);
          return !isRejecting();
        }
      };

      public void begin(long ignored) {
        target.begin(-1);
        state = gatherer.initializer().get();
        input.state = state;
        if (DoppioGathering.this.isParallel() && gatherer.combiner() != DoppioGatherer.SEQUENTIAL
            && input.source.hasCharacteristics(Spliterator.SIZED | Spliterator.SUBSIZED)
            && input.source.estimateSize() > 1) {
          Spliterator<T> prefix = input.source.trySplit();
          if (prefix != null) {
            tail = new Tail<>(input.source, gatherer);
            input.source = prefix;
            input.pending = tail;
            try { Thread$DoppioBuilders.startVirtualThread(tail.task); }
            catch (RuntimeException | Error failure) {
              input.release();
              throw failure;
            }
          }
        }
      }

      public void accept(T element) {
        if (!stopped) stopped = !integrator.integrate(state, element, output);
      }

      public boolean cancellationRequested() { return stopped || output.isRejecting(); }

      public void end() {
        try {
          if (tail != null && !stopped && !output.isRejecting()) {
            A right = tail.await();
            state = gatherer.combiner().apply(state, right);
            input.state = state;
            for (R value : tail.values) if (!output.push(value)) break;
          }
          gatherer.finisher().accept(state, output);
          target.end();
        } finally {
          input.release();
          state = null;
        }
      }
    };
  }
}
