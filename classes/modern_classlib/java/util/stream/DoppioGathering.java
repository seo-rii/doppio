package java.util.stream;

import java.util.Objects;
import java.util.Spliterator;
import java.util.function.Consumer;

/**
 * Run one ordered reduction over the retained stream pipeline. An unsplittable
 * input keeps state local to one sink even when the terminal operation is
 * parallel. Output goes straight to the terminal sink so push can see rejection.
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

  private static final class Input<T> implements Spliterator<T> {
    private final Spliterator<T> source;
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
      Object previous = state;
      state = null;
      if (previous != null) Gatherers.cancel(previous);
    }
  }

  @Override Sink<T> opWrapSink(int flags, Sink<R> target) {
    return new Sink.ChainedReference<T,R>(target) {
      private A state;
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
      }

      public void accept(T element) {
        if (!stopped) stopped = !integrator.integrate(state, element, output);
      }

      public boolean cancellationRequested() { return stopped || output.isRejecting(); }

      public void end() {
        try {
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
