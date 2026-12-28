package java.lang;

import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/** Guest entry points for the modern Thread methods absent from the retained library. */
public final class Thread$DoppioBuilders {
  private Thread$DoppioBuilders() {}

  public static Thread$Builder.OfPlatform ofPlatform() { return new Platform(); }
  public static Thread$Builder.OfVirtual ofVirtual() { return new Virtual(); }
  public static ThreadFactory virtualFactory() { return ofVirtual().factory(); }
  public static Thread startVirtualThread(Runnable task) { return ofVirtual().start(task); }

  public static void sleep(Duration duration) throws InterruptedException {
    if (duration.isNegative()) return;
    long seconds = TimeUnit.SECONDS.toMillis(duration.getSeconds());
    long fraction = duration.getNano() / 1000000;
    if (seconds >= Long.MAX_VALUE - fraction) Thread.sleep(Long.MAX_VALUE);
    else Thread.sleep(seconds + fraction, duration.getNano() % 1000000);
  }

  static ThreadGroup checkedGroup(ThreadGroup group, boolean overridesLoader, RuntimePermission permission) {
    SecurityManager manager = System.getSecurityManager();
    if (group == null && manager != null) group = manager.getThreadGroup();
    if (group == null) group = Thread.currentThread().getThreadGroup();
    group.checkAccess();
    if (manager != null && overridesLoader) manager.checkPermission(permission);
    return group;
  }

  static ThreadLocal.ThreadLocalMap inheritableThreadLocals(Thread parent, boolean inherit) {
    if (!inherit || parent.inheritableThreadLocals == null) return null;
    return ThreadLocal.createInheritedMap(parent.inheritableThreadLocals);
  }

  static ClassLoader contextClassLoader(Thread parent, boolean inherit) {
    return inherit ? parent.getContextClassLoader() : ClassLoader.getSystemClassLoader();
  }

  public static boolean join(Thread thread, Duration duration) throws InterruptedException {
    Objects.requireNonNull(duration);
    Thread.State state = thread.getState();
    if (state == Thread.State.NEW) throw new IllegalThreadStateException("Thread not started");
    if (state == Thread.State.TERMINATED) return true;
    if (duration.isNegative() || duration.isZero()) return false;
    long seconds = TimeUnit.SECONDS.toNanos(duration.getSeconds());
    long fraction = duration.getNano();
    long nanos = seconds > Long.MAX_VALUE - fraction ? Long.MAX_VALUE : seconds + fraction;
    // A positive sub-millisecond timeout must not become an unbounded join(0).
    thread.join(1 + (nanos - 1) / 1_000_000);
    return !thread.isAlive();
  }

  private static final class Settings implements ThreadFactory {
    final boolean virtual;
    String name;
    boolean numbered;
    long counter;
    boolean inherit = true;
    Thread.UncaughtExceptionHandler handler;
    ThreadGroup group;
    Boolean daemon;
    int priority;
    long stackSize;

    Settings(boolean virtual) { this.virtual = virtual; }

    Settings(Settings source) {
      virtual = source.virtual;
      name = source.name;
      numbered = source.numbered;
      counter = source.counter;
      inherit = source.inherit;
      handler = source.handler;
      group = source.group;
      daemon = source.daemon;
      priority = source.priority;
      stackSize = source.stackSize;
    }

    private synchronized String nextName() {
      return numbered ? name + counter++ : name;
    }

    private Thread create(Runnable task, String next) {
      if (virtual) return new Thread$DoppioVirtual(task, next);
      Thread thread = next == null ? new Thread(group, task) : new Thread(group, task, next, stackSize);
      if (daemon != null) thread.setDaemon(daemon.booleanValue());
      if (priority != 0) thread.setPriority(priority);
      return thread;
    }

    @Override public Thread newThread(Runnable task) {
      Objects.requireNonNull(task);
      String next = nextName();
      Thread thread;
      if (inherit) {
        thread = create(task, next);
      } else {
        // The retained Thread constructor always copies the parent's map.
        // Suppress the copy itself so childValue callbacks cannot run.
        Thread parent = Thread.currentThread();
        ThreadLocal.ThreadLocalMap saved = parent.inheritableThreadLocals;
        parent.inheritableThreadLocals = null;
        try {
          thread = create(task, next);
        } finally {
          parent.inheritableThreadLocals = saved;
        }
        thread.setContextClassLoader(ClassLoader.getSystemClassLoader());
      }
      if (handler != null) thread.setUncaughtExceptionHandler(handler);
      return thread;
    }
  }

  private abstract static class Base<B extends Thread$Builder> implements Thread$Builder {
    final Settings settings;
    Base(boolean virtual) { settings = new Settings(virtual); }
    abstract B self();

    public B name(String name) {
      settings.name = Objects.requireNonNull(name);
      settings.numbered = false;
      return self();
    }
    public B name(String prefix, long start) {
      Objects.requireNonNull(prefix);
      if (start < 0) throw new IllegalArgumentException("'start' is negative");
      settings.name = prefix;
      settings.numbered = true;
      settings.counter = start;
      return self();
    }
    public B inheritInheritableThreadLocals(boolean inherit) {
      settings.inherit = inherit;
      return self();
    }
    public B uncaughtExceptionHandler(Thread.UncaughtExceptionHandler handler) {
      settings.handler = Objects.requireNonNull(handler);
      return self();
    }
    public Thread unstarted(Runnable task) { return settings.newThread(task); }
    public Thread start(Runnable task) {
      Thread thread = unstarted(task);
      thread.start();
      return thread;
    }
    public ThreadFactory factory() { return new Settings(settings); }
  }

  private static final class Virtual extends Base<Thread$Builder.OfVirtual> implements Thread$Builder.OfVirtual {
    Virtual() { super(true); }
    Thread$Builder.OfVirtual self() { return this; }
  }

  private static final class Platform extends Base<Thread$Builder.OfPlatform> implements Thread$Builder.OfPlatform {
    Platform() { super(false); }
    Thread$Builder.OfPlatform self() { return this; }
    public Thread$Builder.OfPlatform group(ThreadGroup group) {
      settings.group = Objects.requireNonNull(group);
      return this;
    }
    public Thread$Builder.OfPlatform daemon(boolean daemon) {
      settings.daemon = Boolean.valueOf(daemon);
      return this;
    }
    public Thread$Builder.OfPlatform priority(int priority) {
      if (priority < Thread.MIN_PRIORITY || priority > Thread.MAX_PRIORITY)
        throw new IllegalArgumentException("Priority outside the thread priority range");
      settings.priority = priority;
      return this;
    }
    public Thread$Builder.OfPlatform stackSize(long stackSize) {
      if (stackSize < 0) throw new IllegalArgumentException("'stackSize' is negative");
      settings.stackSize = stackSize;
      return this;
    }
  }
}
