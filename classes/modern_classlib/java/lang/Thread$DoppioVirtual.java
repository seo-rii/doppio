package java.lang;

/**
 * The VM stores a resumable guest stack per thread. The event loop dispatches
 * that stack only while runnable. Waiting and parking release the dispatcher
 * without transferring ownership of the thread object or its locals.
 */
final class Thread$DoppioVirtual extends Thread {
  private static final ThreadGroup GROUP = new ThreadGroup(rootGroup(), "VirtualThreads");
  private boolean entered;

  private static ThreadGroup rootGroup() {
    ThreadGroup group = currentThread().getThreadGroup();
    while (group.getParent() != null) group = group.getParent();
    return group;
  }

  Thread$DoppioVirtual(Runnable task, String name) {
    super(GROUP, task, name == null ? "" : name);
    setDaemon(true);
    setPriority(NORM_PRIORITY);
  }

  @Override public void run() {
    // start0 dispatches this method on this thread's own guest stack.
    // External run() calls and reentrant calls from the task are inert.
    if (currentThread() != this || entered) return;
    entered = true;
    super.run();
  }
}
