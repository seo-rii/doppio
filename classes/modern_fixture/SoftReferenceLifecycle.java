package classes.modern_test;

import java.lang.invoke.MethodHandles;
import java.lang.ref.PhantomReference;
import java.lang.ref.Reference;
import java.lang.ref.ReferenceQueue;
import java.lang.ref.SoftReference;
import java.lang.ref.WeakReference;
import java.lang.reflect.Modifier;

/** Explicit operations and independent memory-demand observations. */
public final class SoftReferenceLifecycle {
  private static final int MiB = 1024 * 1024;

  private static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  private static void explicit() throws Exception {
    var constructor = SoftReference.class.getConstructor(Object.class, ReferenceQueue.class);
    check(constructor.getModifiers() == Modifier.PUBLIC, "constructor modifiers");
    var get = SoftReference.class.getDeclaredMethod("get");
    check(get.getModifiers() == Modifier.PUBLIC, "get modifiers");
    var lookup = MethodHandles.lookup();
    check(lookup.revealDirect(lookup.unreflect(get)).getModifiers() == Modifier.PUBLIC, "direct get");
    Object value = new String("owner");
    ReferenceQueue<Object> queue = new ReferenceQueue<>();
    SoftReference<Object> ref = new SoftReference<>(value, queue);
    check(ref.get() == value && ref.refersTo(value) && !ref.refersTo(new String("owner")), "identity");
    ref.clear();
    ref.clear();
    check(ref.get() == null && ref.refersTo(null) && queue.poll() == null, "clear enqueued");
    check(ref.enqueue() && !ref.enqueue() && queue.remove() == ref && !ref.enqueue(), "explicit enqueue");
    SoftReference<Object> unregistered = new SoftReference<>(value);
    check(!unregistered.enqueue() && unregistered.get() == null, "unregistered");
    SoftReference<Object> empty = new SoftReference<>(null, queue);
    check(empty.get() == null && empty.refersTo(null) && empty.enqueue(), "null referent");
    check(queue.poll() == empty && queue.poll() == null, "queue reuse");
    Reference.reachabilityFence(value);
    System.out.println("EXPLICIT|clear=detached|enqueue=once|unregistered=cleared|null=queued");
  }

  private static void race() throws Exception {
    Object owner = new Object();
    ReferenceQueue<Object> queue = new ReferenceQueue<>();
    SoftReference<Object> ref = new SoftReference<>(owner, queue);
    Object gate = new Object();
    int[] waiting = {0};
    boolean[] go = {false};
    Thread[] workers = new Thread[6];
    boolean[] inserted = new boolean[workers.length];
    Throwable[] errors = new Throwable[workers.length];
    for (int i = 0; i < workers.length; i++) {
      int index = i;
      Runnable action = () -> {
        try {
          synchronized (gate) {
            waiting[0]++;
            gate.notifyAll();
            while (!go[0]) gate.wait();
          }
          if (index % 2 == 0) ref.clear();
          inserted[index] = ref.enqueue();
        } catch (Throwable error) {
          errors[index] = error;
        }
      };
      workers[i] = i % 2 == 0 ? Thread.ofVirtual().start(action) : Thread.ofPlatform().start(action);
    }
    synchronized (gate) {
      while (waiting[0] != workers.length) gate.wait();
      go[0] = true;
      gate.notifyAll();
    }
    int wins = 0;
    for (int i = 0; i < workers.length; i++) {
      workers[i].join();
      if (errors[i] != null) throw new AssertionError(errors[i]);
      if (inserted[i]) wins++;
    }
    check(wins == 1 && queue.poll() == ref && queue.poll() == null, "duplicate or missing");
    check(ref.get() == null && !ref.enqueue(), "resurrection");
    Reference.reachabilityFence(owner);
    System.out.println("RACE|platform=3|virtual=3|insertions=1|cleared=true");
  }

  private static final class Observer extends SoftReference<byte[]> {
    Observer(byte[] owner, ReferenceQueue<byte[]> events) { super(owner, events); }
    @Override public boolean enqueue() { throw new AssertionError("automatic enqueue override"); }
  }

  private static final class Links {
    final ReferenceQueue<byte[]> queue = new ReferenceQueue<>();
    final SoftReference<byte[]> first, second, detached, naked;
    final WeakReference<byte[]> weak;
    final PhantomReference<byte[]> phantom;

    Links() {
      byte[] owner = new byte[12 * MiB];
      touch(owner);
      detached = new SoftReference<>(owner, queue);
      detached.clear();
      first = new Observer(owner, queue);
      second = new SoftReference<>(owner, queue);
      naked = new SoftReference<>(owner);
      weak = new WeakReference<>(owner, queue);
      phantom = new PhantomReference<>(owner, queue);
      check(first.get() == owner && second.get() == owner && weak.get() == owner, "live before demand");
      check(phantom.refersTo(owner) && queue.poll() == null, "premature queue");
      Reference.reachabilityFence(owner);
    }
  }

  private static void touch(byte[] bytes) {
    for (int i = 0; i < bytes.length; i += 4096) bytes[i] = 1;
  }

  private static void pressure() throws Exception {
    Links links = new Links();
    byte[] anchor = {41};
    SoftReference<byte[]> live = new SoftReference<>(anchor, links.queue);
    // Keep 32 MiB of actual, touched backing arrays live through the last check.
    byte[][] allocated = new byte[64][];
    for (int i = 0; i < allocated.length; i++) {
      allocated[i] = new byte[MiB / 2];
      touch(allocated[i]);
    }
    int seen = 0;
    // A bounded experiment. There is no promise of GC or delivery by a deadline.
    for (int i = 0; i < 24 && seen != 15; i++) {
      System.gc();
      Reference<?> next = links.queue.remove(150);
      if (next == null) continue;
      int bit = next == links.first ? 1 : next == links.second ? 2 : next == links.weak ? 4 :
          next == links.phantom ? 8 : 0;
      check(bit != 0 && (seen & bit) == 0, "detached, live, or duplicate notification");
      check(next.refersTo(null) && next.get() == null, "notification before clearing");
      if (bit == 1 || bit == 2) {
        check(links.first.refersTo(null) && links.second.refersTo(null) &&
            links.naked.refersTo(null), "soft alias split");
      }
      seen |= bit;
    }
    check(live.get() == anchor && live.refersTo(anchor), "strong owner cleared");
    check(links.detached.refersTo(null), "detached");
    for (byte[] bytes : allocated) check(bytes[4096] == 1, "lost allocation");
    Reference.reachabilityFence(allocated);
    Reference.reachabilityFence(anchor);
    if (seen != 15) {
      System.out.println("UNOBSERVED|mask=" + seen);
      return;
    }
    check(links.queue.poll() == null && links.naked.get() == null, "stray queue event or live alias");
    check(!links.second.enqueue() && !links.weak.enqueue() && !links.phantom.enqueue(), "repeat enqueue");
    System.out.println("PRESSURE|liveMiB=32|soft=2|naked=cleared|weak=1|phantom=1|detached=0|strong=preserved");
  }

  private static final class Cycle {
    final ReferenceQueue<Object> queue = new ReferenceQueue<>();
    final WeakReference<Object> owner, wrapper;

    Cycle() {
      Object[] target = new Object[1];
      target[0] = new SoftReference<>(target, queue);
      owner = new WeakReference<>(target, queue);
      wrapper = new WeakReference<>(target[0], queue);
      Reference.reachabilityFence(target);
    }
  }

  private static void abandoned() throws Exception {
    // The wrapper must not keep itself alive via its soft referent.
    Cycle links = new Cycle();
    int seen = 0;
    for (int i = 0; i < 24 && seen != 3; i++) {
      System.gc();
      Reference<?> next = links.queue.remove(150);
      if (next == null) continue;
      int bit = next == links.owner ? 1 : next == links.wrapper ? 2 : 0;
      check(bit != 0 && (seen & bit) == 0, "resurrection or duplicate");
      check(next.refersTo(null) && next.get() == null, "notification before clearing");
      seen |= bit;
    }
    if (seen != 3) {
      System.out.println("UNOBSERVED|mask=" + seen);
      return;
    }
    check(links.queue.poll() == null, "stray cycle event");
    System.out.println("ABANDONED|cycle=collected|weak=2|resurrected=0");
  }

  public static void main(String[] args) throws Exception {
    if (args.length != 1) throw new IllegalArgumentException();
    switch (args[0]) {
      case "explicit": explicit(); break;
      case "race": race(); break;
      case "abandoned": abandoned(); break;
      case "pressure": pressure(); break;
      default: throw new IllegalArgumentException(args[0]);
    }
  }
}
