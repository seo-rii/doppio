package java.lang.ref;

import java.util.Objects;
import java.util.concurrent.ThreadFactory;

public final class Cleaner {
  private final Worker worker = new Worker();

  private Cleaner(ThreadFactory factory) {
    Thread thread = Objects.requireNonNull(factory.newThread(worker));
    thread.setDaemon(true);
    worker.initialize(this, thread);
    thread.start();
  }

  public static Cleaner create() {
    return new Cleaner(task -> {
      Thread thread = new Thread(task, "Cleaner");
      thread.setContextClassLoader(ClassLoader.getSystemClassLoader());
      return thread;
    });
  }

  public static Cleaner create(ThreadFactory factory) {
    return new Cleaner(Objects.requireNonNull(factory));
  }

  public Cleanable register(Object owner, Runnable action) {
    Objects.requireNonNull(owner);
    CleanableImpl ticket = new CleanableImpl(worker, Objects.requireNonNull(action));
    worker.track(owner, ticket);
    Reference.reachabilityFence(this);
    return ticket;
  }

  public interface Cleanable {
    void clean();
  }

  // Keep the daemon independent of the Cleaner and of all registered owners.
  private static final class Worker implements Runnable {
    native void initialize(Cleaner cleaner, Thread thread);
    native void track(Object owner, Cleanable ticket);
    native void retire(Cleanable ticket);
    native Cleanable take();

    @Override public void run() {
      for (;;) {
        Cleanable next = take();
        if (next == null) return;
        try {
          next.clean();
        } catch (Throwable ignored) {
          // Automatic cleanup failures must not stop other registrations.
        }
      }
    }
  }

  private static final class CleanableImpl implements Cleanable {
    private final Worker worker;
    private Runnable action;
    CleanableImpl(Worker worker, Runnable action) {
      this.worker = worker;
      this.action = action;
    }

    @Override public void clean() {
      Runnable claimed;
      synchronized (this) {
        claimed = action;
        if (claimed == null) return;
        action = null;
      }
      worker.retire(this);
      claimed.run();
    }
  }
}
