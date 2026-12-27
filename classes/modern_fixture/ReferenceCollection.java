package classes.modern_test;

import java.lang.ref.PhantomReference;
import java.lang.ref.Reference;
import java.lang.ref.ReferenceQueue;
import java.lang.ref.WeakReference;

/** Advisory collection experiment. Retain the wrappers and release only the owner. */
public final class ReferenceCollection {
  private static final ReferenceQueue<Object> queue = new ReferenceQueue<>();
  private static WeakReference<Object> weak, detached, naked;
  private static PhantomReference<Object> phantom;

  private static final class Observer extends WeakReference<Object> {
    Observer(Object owner) { super(owner, queue); }
    @Override public boolean enqueue() {
      throw new AssertionError("automatic delivery must not invoke an enqueue override");
    }
  }

  private static void check(boolean condition, String name) {
    if (!condition) throw new AssertionError(name);
  }

  private static void retain() throws Exception {
    Object owner = new Object();
    InheritableThreadLocal<Object> local = new InheritableThreadLocal<>();
    local.set(owner);
    try {
      weak = new Observer(owner);
    } finally {
      local.remove();
    }
    detached = new WeakReference<>(owner, queue);
    naked = new WeakReference<>(owner);
    phantom = new PhantomReference<>(owner, queue);
    detached.clear();
    for (int i = 0; i < 4; i++) {
      System.gc();
      Thread.sleep(100);
      check(queue.poll() == null && weak.get() == owner && naked.get() == owner, "premature collection");
      check(phantom.get() == null && phantom.refersTo(owner), "phantom");
    }
    Reference.reachabilityFence(owner);
  }

  public static void main(String[] args) throws Exception {
    retain();
    int weakCount = 0, phantomCount = 0;
    for (int attempt = 0; attempt < 100 && (weakCount == 0 || phantomCount == 0); attempt++) {
      System.gc();
      Reference<?> next = queue.remove(100);
      if (next == null) continue;
      if (next == weak) weakCount++;
      else if (next == phantom) phantomCount++;
      else throw new AssertionError("unexpected queue entry");
      check(next.refersTo(null) && next.get() == null, "queue before clearing");
      check(weakCount <= 1 && phantomCount <= 1, "duplicate");
    }
    if (weakCount == 0 || phantomCount == 0) {
      System.out.println("UNOBSERVED|weak=" + weakCount + "|phantom=" + phantomCount);
      return;
    }
    check(naked.get() == null && naked.refersTo(null) && detached.refersTo(null), "ordinary weak link");
    check(!phantom.enqueue() && !naked.enqueue(), "repeat enqueue");
    check(queue.remove(150) == null, "late or detached queue entry");
    Reference.reachabilityFence(null);
    System.out.println("COLLECTED|weak=1|phantom=1|detached=0|naked=cleared|duplicate=0");
  }
}
