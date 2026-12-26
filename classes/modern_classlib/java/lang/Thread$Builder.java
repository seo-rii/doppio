package java.lang;

import java.util.concurrent.ThreadFactory;

/** Builder contracts for the retained Thread implementation. */
public interface Thread$Builder {
  Thread$Builder name(String name);
  Thread$Builder name(String prefix, long start);
  Thread$Builder inheritInheritableThreadLocals(boolean inherit);
  Thread$Builder uncaughtExceptionHandler(Thread.UncaughtExceptionHandler handler);
  Thread unstarted(Runnable task);
  Thread start(Runnable task);
  ThreadFactory factory();

  interface OfPlatform extends Thread$Builder {
    OfPlatform name(String name);
    OfPlatform name(String prefix, long start);
    OfPlatform inheritInheritableThreadLocals(boolean inherit);
    OfPlatform uncaughtExceptionHandler(Thread.UncaughtExceptionHandler handler);
    OfPlatform group(ThreadGroup group);
    OfPlatform daemon(boolean daemon);
    default OfPlatform daemon() { return daemon(true); }
    OfPlatform priority(int priority);
    OfPlatform stackSize(long stackSize);
  }

  interface OfVirtual extends Thread$Builder {
    OfVirtual name(String name);
    OfVirtual name(String prefix, long start);
    OfVirtual inheritInheritableThreadLocals(boolean inherit);
    OfVirtual uncaughtExceptionHandler(Thread.UncaughtExceptionHandler handler);
  }
}
