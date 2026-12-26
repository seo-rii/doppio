package classes.modern_test;

import java.lang.ref.Cleaner;
import java.lang.ref.PhantomReference;
import java.lang.ref.Reference;
import java.lang.ref.ReferenceQueue;
import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicInteger;

/** Independent deterministic Java 21/25 groups. No GC request, delay or GC deadline. */
public final class ReferenceLifecycle {
  private static void require(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  private static void explicit() {
    Cleaner cleaner = Cleaner.create();
    Object owner = new Object();
    Thread caller = Thread.currentThread();
    int[] calls = {0};
    Cleaner.Cleanable[] ticket = new Cleaner.Cleanable[1];
    ticket[0] = cleaner.register(owner, () -> {
      require(Thread.currentThread() == caller, "explicit clean on another thread");
      require(++calls[0] == 1, "recursive or repeated action");
      ticket[0].clean();
    });
    ticket[0].clean();
    ticket[0].clean();
    require(calls[0] == 1, "missing explicit action");

    IllegalStateException failure = new IllegalStateException("expected");
    Cleaner.Cleanable failing = cleaner.register(owner, () -> {
      calls[0]++;
      throw failure;
    });
    try {
      failing.clean();
      throw new AssertionError("explicit failure swallowed");
    } catch (IllegalStateException actual) {
      require(actual == failure, "changed exception identity");
    }
    failing.clean();
    require(calls[0] == 2, "failed action repeated");
    Reference.reachabilityFence(owner);
    System.out.println("CLEANER|explicit|recursive=once|failure=identical|retries=0");
  }

  private static void concurrent() throws InterruptedException {
    Object owner = new Object();
    Object gate = new Object();
    AtomicInteger calls = new AtomicInteger();
    int[] ready = {0};
    Thread[] winner = new Thread[1];
    Thread[] workers = new Thread[4];
    Throwable[] failures = new Throwable[workers.length];
    Cleaner.Cleanable ticket = Cleaner.create().register(owner, () -> {
      winner[0] = Thread.currentThread();
      calls.incrementAndGet();
      Thread.yield();
    });
    for (int i = 0; i < workers.length; i++) {
      int index = i;
      workers[i] = new Thread(() -> {
        try {
          synchronized (gate) {
            ready[0]++;
            gate.notifyAll();
            while (ready[0] < workers.length) gate.wait();
          }
          ticket.clean();
          ticket.clean();
        } catch (Throwable error) { failures[index] = error; }
      });
      workers[i].start();
    }
    boolean owned = false;
    for (int i = 0; i < workers.length; i++) {
      workers[i].join();
      if (failures[i] != null) throw new AssertionError(failures[i]);
    }
    for (Thread worker : workers) if (worker == winner[0]) owned = true;
    ticket.clean();
    require(owned && calls.get() == 1, "ownership or action count");
    Reference.reachabilityFence(owner);
    System.out.println("CLEANER|concurrent|callers=4|actions=1|owner=caller");
  }

  private static void queue() throws InterruptedException {
    Object owner = new Object();
    ReferenceQueue<Object> queue = new ReferenceQueue<>();
    WeakReference<Object> weak = new WeakReference<>(owner, queue);
    require(weak.get() == owner && queue.poll() == null, "referent missing");
    weak.clear();
    require(weak.get() == null && queue.poll() == null, "clear enqueued a reference");
    require(weak.enqueue() && !weak.enqueue(), "weak enqueue count");
    require(queue.remove() == weak && queue.poll() == null && !weak.enqueue(), "weak queue identity");
    PhantomReference<Object> phantom = new PhantomReference<>(owner, queue);
    require(phantom.get() == null, "phantom exposed referent");
    phantom.clear();
    require(phantom.enqueue() && queue.poll() == phantom && !phantom.enqueue(), "phantom queue identity");
    require(queue.poll() == null, "extra queue record");
    Reference.reachabilityFence(owner);
    System.out.println("REFERENCE|queue|clear=detached|weak=once|phantom=once");
  }

  private static void enqueue() {
    Object owner = new String("payload");
    ReferenceQueue<Object> queue = new ReferenceQueue<>();
    WeakReference<Object> weak = new WeakReference<>(owner, queue);
    require(weak.refersTo(owner) && !weak.refersTo(new String("payload")), "identity");
    require(weak.enqueue() && weak.get() == null && weak.refersTo(null), "enqueue clears weak");
    require(queue.poll() == weak && !weak.enqueue(), "first queue event");
    PhantomReference<Object> phantom = new PhantomReference<>(owner, queue);
    require(phantom.get() == null && phantom.refersTo(owner), "phantom identity");
    require(phantom.enqueue() && phantom.refersTo(null), "enqueue clears phantom");
    require(queue.poll() == phantom && queue.poll() == null, "second queue event");
    WeakReference<Object> unregistered = new WeakReference<>(owner);
    require(!unregistered.enqueue() && unregistered.refersTo(null), "unregistered clear");
    Reference.reachabilityFence(owner);
    System.out.println("REFERENCE|enqueue|identity=true|weak=cleared|phantom=cleared|unregistered=cleared");
  }

  private static void cancellation() throws InterruptedException {
    ReferenceQueue<Object> queue = new ReferenceQueue<>();
    Object gate = new Object();
    boolean[] state = new boolean[2];
    Throwable[] failure = new Throwable[1];
    Thread waiter = new Thread(() -> {
      synchronized (gate) {
        state[0] = true;
        gate.notifyAll();
      }
      try {
        queue.remove();
        failure[0] = new AssertionError("empty queue returned");
      } catch (InterruptedException expected) {
        state[1] = !Thread.currentThread().isInterrupted();
      } catch (Throwable error) { failure[0] = error; }
    });
    waiter.start();
    synchronized (gate) { while (!state[0]) gate.wait(); }
    waiter.interrupt();
    waiter.join();
    if (failure[0] != null) throw new AssertionError(failure[0]);
    require(state[1] && queue.poll() == null, "cancellation did not clear interrupt");
    Object owner = new Object();
    WeakReference<Object> next = new WeakReference<>(owner, queue);
    next.clear();
    require(next.enqueue() && queue.remove() == next && queue.poll() == null, "queue not reusable");
    Reference.reachabilityFence(owner);
    System.out.println("REFERENCE|cancellation|interrupted=true|flag=cleared|queue=reused");
  }

  private static void factory() {
    Thread[] created = new Thread[1];
    Cleaner cleaner = Cleaner.create(task -> {
      require(created[0] == null && task != null, "unexpected cleaner factory invocation");
      created[0] = new Thread(task, "fixture-cleaner");
      return created[0];
    });
    require(created[0] != null && created[0].isDaemon() && created[0].isAlive(), "worker did not start");
    Object owner = new Object();
    int[] calls = {0};
    Cleaner.Cleanable ticket = cleaner.register(owner, () -> calls[0]++);
    ticket.clean();
    require(calls[0] == 1, "explicit cleanup with custom factory");
    Reference.reachabilityFence(owner);
    Reference.reachabilityFence(cleaner);
    System.out.println("CLEANER|factory|created=1|daemon=true|started=true");
  }

  public static void main(String[] args) throws Exception {
    require(args.length == 1, "one group required");
    switch (args[0]) {
      case "explicit": explicit(); break;
      case "concurrent": concurrent(); break;
      case "queue": queue(); break;
      case "enqueue": enqueue(); break;
      case "cancellation": cancellation(); break;
      case "factory": factory(); break;
      default: throw new IllegalArgumentException(args[0]);
    }
  }
}
