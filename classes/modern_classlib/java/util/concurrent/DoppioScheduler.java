package java.util.concurrent;

import java.util.*;
import java.util.function.Consumer;
import static java.util.concurrent.TimeUnit.NANOSECONDS;

/** One pending set per pool. Timers publish work, pool workers run it. */
final class DoppioScheduler {
  private final ForkJoinPool pool;
  private final Set<Alarm> pending = new HashSet<>();
  private boolean cancelDelayed;
  private volatile boolean stopping;
  private volatile Thread dispatcher;
  private ScheduledThreadPoolExecutor clock;

  private DoppioScheduler(ForkJoinPool pool) { this.pool = pool; }

  static DoppioScheduler get(ForkJoinPool pool, DoppioScheduler current) {
    return current == null ? new DoppioScheduler(pool) : current;
  }

  static boolean stopped(DoppioScheduler state, boolean previous) {
    return previous || (state != null && state.stopping);
  }

  static void checkSubmission(DoppioScheduler state) {
    if (state != null && state.stopping && state.dispatcher != Thread.currentThread()) {
      throw new RejectedExecutionException();
    }
  }

  private interface Alarm {
    void fire();
    void disarm();
    boolean recurring();
  }

  private ScheduledFuture<?> arm(Alarm alarm, long nanos) {
    if (clock == null) {
      clock = new ScheduledThreadPoolExecutor(1, work -> {
        Thread thread = new Thread(work, "ForkJoinPool-delay");
        thread.setDaemon(true);
        return thread;
      });
      clock.setRemoveOnCancelPolicy(true);
    }
    pending.add(alarm);
    try {
      return clock.schedule(alarm::fire, nanos, NANOSECONDS);
    } catch (RuntimeException | Error failure) {
      pending.remove(alarm);
      throw failure;
    }
  }

  static boolean shutdown(DoppioScheduler state, boolean now) {
    if (state == null || state.pool == ForkJoinPool.commonPool()) return true;
    synchronized (state) {
      state.stopping = true;
      for (Alarm alarm : new ArrayList<>(state.pending)) {
        if (now || state.cancelDelayed || alarm.recurring()) {
          state.pending.remove(alarm);
          alarm.disarm();
        }
      }
      if (!state.pending.isEmpty()) return false;
      if (state.clock != null) state.clock.shutdown();
      return true;
    }
  }

  private void discard(Alarm alarm, ScheduledFuture<?> ticket) {
    boolean finish;
    synchronized (this) {
      if (ticket != null) ticket.cancel(false);
      finish = pending.remove(alarm) && stopping && pending.isEmpty();
    }
    if (finish) pool.shutdown();
  }

  void cancelDelayedTasksOnShutdown() {
    synchronized (this) { cancelDelayed = true; }
    if (stopping) pool.shutdown();
  }

  synchronized long getDelayedTaskCount() { return pending.size(); }

  private final class Scheduled<T> extends DoppioJoins.Adapted<T> implements ScheduledFuture<T>, Alarm {
    private static final long serialVersionUID = 1L;
    private final long period;
    private volatile long deadline;
    private volatile ScheduledFuture<?> ticket;

    Scheduled(Callable<T> work, long nanos, long period) {
      super(work);
      this.period = period;
      this.deadline = System.nanoTime() + Math.max(0L, nanos);
    }

    public long getDelay(TimeUnit unit) { return unit.convert(deadline - System.nanoTime(), NANOSECONDS); }
    public int compareTo(Delayed other) {
      if (other == this) return 0;
      return Long.compare(getDelay(NANOSECONDS), other.getDelay(NANOSECONDS));
    }
    public boolean recurring() { return period != 0; }

    void enqueue() {
      synchronized (DoppioScheduler.this) {
        if (!isDone()) ticket = arm(this, getDelay(NANOSECONDS));
      }
    }

    public void fire() {
      boolean finish;
      synchronized (DoppioScheduler.this) {
        if (!pending.remove(this)) return;
        dispatcher = Thread.currentThread();
        try {
          if (!isDone()) pool.submit((ForkJoinTask<T>) this);
        } catch (RejectedExecutionException closed) {
          cancel(false);
        } finally {
          dispatcher = null;
        }
        finish = stopping && pending.isEmpty();
      }
      if (finish) pool.shutdown();
    }

    public void disarm() { cancel(false); }
    public boolean cancel(boolean interrupt) {
      boolean cancelled = super.cancel(interrupt);
      if (cancelled) discard(this, ticket);
      return cancelled;
    }

    protected boolean exec() {
      if (!super.exec()) return false;
      if (period == 0) return true;
      synchronized (DoppioScheduler.this) {
        if (stopping) cancel(false);
        else if (!isDone()) {
          deadline = period > 0 ? deadline + period : System.nanoTime() - period;
          enqueue();
        }
      }
      return false;
    }
  }

  private synchronized <T> ScheduledFuture<T> submit(Callable<T> work, long delay, long period) {
    if (pool.isShutdown()) throw new RejectedExecutionException();
    Scheduled<T> scheduled = new Scheduled<>(work, delay, period);
    scheduled.enqueue();
    return scheduled;
  }

  ScheduledFuture<?> schedule(Runnable action, long delay, TimeUnit unit) {
    return submit(Executors.callable(action), unit.toNanos(delay), 0);
  }

  <T> ScheduledFuture<T> schedule(Callable<T> work, long delay, TimeUnit unit) {
    return submit(Objects.requireNonNull(work), unit.toNanos(delay), 0);
  }

  ScheduledFuture<?> scheduleAtFixedRate(Runnable action, long delay, long period, TimeUnit unit) {
    if (period <= 0) throw new IllegalArgumentException();
    return submit(Executors.callable(action), unit.toNanos(delay), unit.toNanos(period));
  }

  ScheduledFuture<?> scheduleWithFixedDelay(Runnable action, long delay, long pause, TimeUnit unit) {
    if (pause <= 0) throw new IllegalArgumentException();
    return submit(Executors.callable(action), unit.toNanos(delay), -unit.toNanos(pause));
  }

  private final class Timed<T> extends DoppioJoins.Adapted<T> implements Alarm {
    private static final long serialVersionUID = 1L;
    private final Consumer<? super ForkJoinTask<T>> action;
    private volatile ScheduledFuture<?> ticket;

    Timed(Callable<T> work, Consumer<? super ForkJoinTask<T>> action) {
      super(work);
      this.action = action;
    }

    public void fire() {
      boolean finish;
      synchronized (DoppioScheduler.this) {
        if (!pending.remove(this)) return;
        finish = stopping && pending.isEmpty();
      }
      try {
        if (!isDone()) {
          if (action == null) cancel(true);
          else {
            action.accept(this);
            interruptRunner();
          }
        }
      } finally {
        if (finish) pool.shutdown();
      }
    }

    public void disarm() { ticket.cancel(false); }
    public boolean recurring() { return false; }
    public boolean cancel(boolean interrupt) {
      boolean cancelled = super.cancel(interrupt);
      if (cancelled) discard(this, ticket);
      return cancelled;
    }
    protected boolean exec() {
      try { return super.exec(); }
      finally { discard(this, ticket); }
    }
  }

  synchronized <T> ForkJoinTask<T> submitWithTimeout(Callable<T> work, long timeout, TimeUnit unit,
                                                     Consumer<? super ForkJoinTask<T>> action) {
    if (pool.isShutdown()) throw new RejectedExecutionException();
    Timed<T> task = new Timed<>(work, action);
    task.ticket = arm(task, unit.toNanos(timeout));
    try {
      return pool.submit((ForkJoinTask<T>) task);
    } catch (RuntimeException | Error failure) {
      task.cancel(false);
      throw failure;
    }
  }

  static <T> List<Future<T>> invokeAllUninterruptibly(ForkJoinPool pool,
                                                      Collection<? extends Callable<T>> work) {
    List<Future<T>> tasks = new ArrayList<>(work.size());
    try {
      for (Callable<T> call : work) tasks.add(pool.submit(ForkJoinTask.adapt(call)));
      for (int i = tasks.size() - 1; i >= 0; i--) ((ForkJoinTask<?>) tasks.get(i)).quietlyJoin();
      return tasks;
    } catch (RuntimeException | Error failure) {
      for (Future<T> task : tasks) task.cancel(true);
      throw failure;
    }
  }
}
