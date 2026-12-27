package classes.modern_test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;

/** Counters are compared around barriers. The native VM can add carrier threads. */
public final class ThreadManagement {
  private static void check(boolean condition, String label) {
    if (!condition) throw new AssertionError(label);
  }

  private static final class Gate implements Runnable {
    private int entered;
    private boolean open;
    public synchronized void run() {
      entered++;
      notifyAll();
      while (!open) {
        try { wait(); }
        catch (InterruptedException failure) { throw new AssertionError(failure); }
      }
    }
    synchronized void await(int n) throws InterruptedException {
      while (entered < n) wait();
    }
    synchronized void release() {
      open = true;
      notifyAll();
    }
  }

  private static boolean contains(long[] ids, Thread thread) {
    for (long id : ids) if (id == thread.threadId()) return true;
    return false;
  }

  public static void main(String[] args) throws Exception {
    ThreadMXBean bean = ManagementFactory.getThreadMXBean();
    Gate gate = new Gate();
    Thread worker = Thread.ofPlatform().daemon(false).unstarted(gate);
    Thread daemon = Thread.ofPlatform().daemon(true).unstarted(gate);
    long[] baseline = bean.getAllThreadIds();
    check(contains(baseline, Thread.currentThread()), "main");
    check(!contains(baseline, worker) && !contains(baseline, daemon), "unstarted");
    int initial = bean.getThreadCount();
    int background = bean.getDaemonThreadCount();
    long starts = bean.getTotalStartedThreadCount();
    check(initial > 0 && starts >= initial, "startup");
    bean.resetPeakThreadCount();
    int peak;
    long started;
    try {
      worker.start();
      daemon.start();
      gate.await(2);
      long[] active = bean.getAllThreadIds();
      check(contains(active, worker) && contains(active, daemon), "live ids");
      check(bean.getThreadCount() >= initial + 2, "live count");
      check(bean.getDaemonThreadCount() >= background + 1, "daemon");
      check(bean.getThreadCount() - bean.getDaemonThreadCount() >= initial - background + 1, "worker");
      peak = bean.getPeakThreadCount();
      started = bean.getTotalStartedThreadCount();
      check(peak >= initial + 2 && started >= starts + 2, "peak and total");
    } finally {
      gate.release();
      worker.join();
      daemon.join();
    }
    long[] after = bean.getAllThreadIds();
    check(!contains(after, worker) && !contains(after, daemon), "retired");
    check(bean.getTotalStartedThreadCount() >= started, "total regressed");
    check(bean.getPeakThreadCount() >= peak, "peak regressed");
    bean.resetPeakThreadCount();
    check(bean.getPeakThreadCount() == bean.getThreadCount(), "reset peak");
    check(bean.getTotalStartedThreadCount() >= started, "reset affected total");

    Gate virtualGate = new Gate();
    Thread virtual = Thread.ofVirtual().start(virtualGate);
    try {
      virtualGate.await(1);
      check(virtual.isAlive() && virtual.isVirtual(), "virtual not alive");
      long[] ids = bean.getAllThreadIds();
      check(!contains(ids, virtual), "virtual id included");
      check(contains(ids, Thread.currentThread()), "missing main");
    } finally {
      virtualGate.release();
      virtual.join();
    }
    System.out.println("THREADS|live=2|daemon=1|peak=retained|total=retained|reset=live|virtual=excluded");
  }
}
