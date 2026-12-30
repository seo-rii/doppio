package sun.nio.ch;

import java.io.IOException;
import java.nio.channels.*;
import java.nio.channels.spi.AsynchronousChannelProvider;
import java.util.*;
import java.util.concurrent.*;

/** The VM selector's event generation drives nonblocking transport operations.
 * Only completed handlers run in the group's executor. Even a one-thread
 * completion pool can therefore serve both sides of a connection. */
public final class DoppioAsyncProvider extends AsynchronousChannelProvider {
  private Group shared;

  @Override public AsynchronousChannelGroup openAsynchronousChannelGroup(int size, ThreadFactory factory) {
    return new Group(this, Executors.newFixedThreadPool(size, Objects.requireNonNull(factory)));
  }

  @Override public AsynchronousChannelGroup openAsynchronousChannelGroup(ExecutorService executor, int initialSize) {
    return new Group(this, Objects.requireNonNull(executor));
  }

  private synchronized Group group(AsynchronousChannelGroup group) {
    if (group == null) {
      if (shared == null) shared = new Group(this, Executors.newCachedThreadPool(task -> {
        Thread thread = new Thread(task, "Doppio TCP completion");
        thread.setDaemon(true);
        return thread;
      }));
      return shared;
    }
    if (!(group instanceof Group) || group.provider() != this) throw new IllegalChannelGroupException();
    return (Group) group;
  }

  @Override public AsynchronousSocketChannel openAsynchronousSocketChannel(AsynchronousChannelGroup group)
      throws IOException {
    return new DoppioAsyncSocket(group(group), SocketChannel.open());
  }

  @Override public AsynchronousServerSocketChannel openAsynchronousServerSocketChannel(AsynchronousChannelGroup group)
      throws IOException {
    return new DoppioAsyncServer(group(group));
  }

  interface Attempt<V> {
    /** Complete the operation or leave it pending until the next event. */
    void run(Pending<V> result) throws IOException;
  }

  static final class Group extends AsynchronousChannelGroup {
    private final Set<Endpoint> channels = new HashSet<>();
    private final Set<Pending<?>> operations = new LinkedHashSet<>();
    private final ExecutorService pool;
    private boolean shutdown, running;

    Group(AsynchronousChannelProvider provider, ExecutorService executor) {
      super(provider);
      pool = executor;
    }

    @Override public synchronized boolean isShutdown() { return shutdown; }
    @Override public boolean isTerminated() { return pool.isTerminated(); }
    @Override public boolean awaitTermination(long timeout, TimeUnit unit) throws InterruptedException {
      return pool.awaitTermination(timeout, unit);
    }
    @Override public synchronized void shutdown() {
      shutdown = true;
      if (channels.isEmpty()) pool.shutdown();
    }
    @Override public synchronized void shutdownNow() throws IOException {
      shutdown();
      IOException problem = null;
      for (Endpoint endpoint : channels.toArray(new Endpoint[0])) {
        try { endpoint.close(); }
        catch (IOException e) {
          if (problem == null) problem = e;
          else problem.addSuppressed(e);
        }
      }
      if (problem != null) throw problem;
    }

    void dispatch(Runnable completion) {
      // A request against an already closed channel can arrive after
      // termination. Its failure still needs to reach the handler.
      try { pool.execute(completion); }
      catch (RejectedExecutionException stopped) {
        Thread worker = new Thread(completion, "Doppio TCP closed");
        worker.setDaemon(true);
        worker.start();
      }
    }

    private void submit(Pending<?> operation) {
      operations.add(operation);
      if (running) {
        DoppioSelector.signal();
        return;
      }
      Thread worker = new Thread(this::process, "Doppio TCP events");
      worker.setDaemon(true);
      running = true;
      worker.start();
    }

    private void process() {
      for (;;) {
        int generation = DoppioSelector.generation();
        int delay = 0;
        synchronized (this) {
          for (Pending<?> operation : operations.toArray(new Pending<?>[0])) {
            if (operation.isDone()) continue;
            operation.advance();
            if (!operation.isDone() && operation.timed) {
              long remaining = operation.deadline - System.nanoTime();
              int millis = (int) Math.min(Integer.MAX_VALUE, 1 + Math.max(0, remaining - 1) / 1000000);
              if (delay == 0 || millis < delay) delay = millis;
            }
          }
          if (operations.isEmpty()) {
            running = false;
            return;
          }
        }
        DoppioSelector.awaitChange(generation, delay);
      }
    }
  }

  /** All changes to pending slots, transport state and group membership
   * are serialized on the group. No blocking I/O runs under this lock. */
  static final class Endpoint {
    final Group group;
    final SelectableChannel transport;
    private int disabled;

    Endpoint(Group group, SelectableChannel transport) throws IOException {
      this.group = group;
      this.transport = transport;
      synchronized (group) {
        try {
          if (group.isShutdown()) throw new ShutdownChannelGroupException();
          transport.configureBlocking(false);
          group.channels.add(this);
        } catch (IOException | RuntimeException failure) {
          transport.close();
          throw failure;
        }
      }
    }

    void close() throws IOException {
      synchronized (group) {
        if (!group.channels.remove(this)) return;
        try { transport.close(); }
        finally {
          for (Pending<?> op : group.operations.toArray(new Pending<?>[0])) {
            if (op.endpoint == this) op.fail(new AsynchronousCloseException());
          }
          DoppioSelector.signal();
          if (group.isShutdown() && group.channels.isEmpty()) group.pool.shutdown();
        }
      }
    }

    <V,A> Future<V> start(int kind, long timeout, TimeUnit unit, A attachment,
                          CompletionHandler<V,? super A> handler, Attempt<V> attempt) {
      synchronized (group) {
        Pending<V> op = new Pending<>(this, kind, timeout, unit, attempt);
        if (handler != null) op.callback = () -> {
          if (op.failure == null) handler.completed(op.value, attachment);
          else handler.failed(op.failure, attachment);
        };
        if (!transport.isOpen()) {
          op.fail(new ClosedChannelException());
          return op;
        }
        if ((disabled & kind) != 0) throw new IllegalStateException("Operation cancelled or timed out");
        for (Pending<?> other : group.operations) {
          if (other.endpoint != this || other.kind != kind) continue;
          switch (kind) {
            case SelectionKey.OP_CONNECT: throw new ConnectionPendingException();
            case SelectionKey.OP_ACCEPT: throw new AcceptPendingException();
            case SelectionKey.OP_READ: throw new ReadPendingException();
            default: throw new WritePendingException();
          }
        }
        group.submit(op);
        return op;
      }
    }
  }

  /** FutureTask provides wait, timed get and exceptional completion. The
   * group worker is the only producer, so callers cannot start the task. */
  static final class Pending<V> extends FutureTask<V> {
    private final Endpoint endpoint;
    private final int kind;
    private final Attempt<V> attempt;
    private final boolean timed;
    private final long deadline;
    private Runnable callback;
    private V value;
    private Throwable failure;

    Pending(Endpoint endpoint, int kind, long timeout, TimeUnit unit, Attempt<V> attempt) {
      super(() -> null);
      this.endpoint = endpoint;
      this.kind = kind;
      this.attempt = attempt;
      timed = timeout > 0;
      deadline = timed ? System.nanoTime() + unit.toNanos(timeout) : 0;
    }

    @Override public void run() {}

    private void advance() {
      if (timed && deadline - System.nanoTime() <= 0) {
        endpoint.disabled |= kind;
        fail(new InterruptedByTimeoutException());
        return;
      }
      try { attempt.run(this); }
      catch (IOException | RuntimeException failure) {
        fail(failure);
        if (kind == SelectionKey.OP_CONNECT) {
          try { endpoint.close(); }
          catch (IOException ignored) {}
        }
      }
    }

    @Override public boolean cancel(boolean interrupt) {
      synchronized (endpoint.group) {
        if (!super.cancel(false)) return false;
        endpoint.disabled |= kind;
        if (interrupt) {
          try { endpoint.close(); }
          catch (IOException ignored) {}
        }
        DoppioSelector.signal();
        return true;
      }
    }

    void complete(V result) { value = result; set(result); }
    void fail(Throwable problem) { failure = problem; setException(problem); }

    @Override protected void done() {
      endpoint.group.operations.remove(this);
      if (callback != null) endpoint.group.dispatch(callback);
    }
  }
}
