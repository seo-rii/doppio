package classes.modern_test;

import java.time.Duration;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.locks.LockSupport;

/** Java 21 and 25, unchanged guest inputs. The host watchdog bounds stalled progress. */
public final class ThreadLifecycle {
    private static final ThreadLocal<Object> LOCAL = new ThreadLocal<>();
    private static final InheritableThreadLocal<Object> INHERITED = new InheritableThreadLocal<>();

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    private static final class Task implements Runnable {
        final Object inherited;
        final boolean virtual;
        final Runnable action;
        Thread observed;
        int calls;
        Throwable failure;
        Task(boolean virtual, Object inherited, Runnable action) {
            this.virtual = virtual;
            this.inherited = inherited;
            this.action = action;
        }
        public void run() {
            try {
                observed = Thread.currentThread();
                calls++;
                require(observed.isVirtual() == virtual, "wrong current thread kind");
                require(LOCAL.get() == null && INHERITED.get() == inherited, "local inheritance");
                LOCAL.set(this);
                action.run();
                require(observed == Thread.currentThread() && LOCAL.get() == this, "lost task context");
            } catch (Throwable problem) {
                failure = problem;
            } finally {
                LOCAL.remove();
            }
        }
        void finish(Thread t) throws Exception {
            t.join();
            if (failure != null) throw new AssertionError(failure);
            require(calls == 1 && observed == t && t.isVirtual() == virtual, "start identity or count");
            require(t.getState() == Thread.State.TERMINATED && !t.isAlive(), "termination");
            require(t.join(Duration.ZERO), "completed join");
            try {
                t.start();
                throw new AssertionError("second start accepted");
            } catch (IllegalThreadStateException expected) {}
        }
    }

    // Keep each builder descriptor out of every other driver's constant pool.
    private static final class Platform {
        static void run() throws Exception {
            Builders.check(false, Thread.ofPlatform().name("task-", 7).daemon(false));
        }
    }

    private static final class Virtual {
        static void run() throws Exception {
            Builders.check(true, Thread.ofVirtual().name("task-", 7));
        }
    }

    private static final class Builders {
      static void check(boolean virtual, Thread.Builder builder) throws Exception {
        Object input = new Object();
        INHERITED.set(input);
        ThreadFactory factory = builder.factory();
        Task first = new Task(virtual, input, () -> {});
        Thread t = builder.unstarted(first);
        long id = t.threadId();
        require(id > 0 && t.getState() == Thread.State.NEW && !t.isAlive(), "new thread state");
        require(t.isVirtual() == virtual && t.isDaemon() == virtual, "daemon mode");
        require(t.getName().equals("task-7"), "builder first name");
        try {
            t.join(Duration.ZERO);
            throw new AssertionError("duration join on unstarted thread");
        } catch (IllegalThreadStateException expected) {}
        if (virtual) {
            t.run();
            require(first.calls == 0, "direct run executed a virtual thread");
            try {
                t.setDaemon(false);
                throw new AssertionError("virtual daemon disabled");
            } catch (IllegalArgumentException expected) {}
        }
        INHERITED.set(new Object());
        t.start();
        first.finish(t);
        require(id == t.threadId(), "id changed");
        Task second = new Task(virtual, null, () -> {});
        Thread next = builder.inheritInheritableThreadLocals(false).start(second);
        second.finish(next);
        require(next.getName().equals("task-8") && next != t, "builder counter");
        for (int i = 7; i <= 8; i++) {
            Task task = new Task(virtual, INHERITED.get(), () -> {});
            Thread made = factory.newThread(task);
            require(made.getState() == Thread.State.NEW && made.getName().equals("task-" + i), "factory snapshot");
            made.start();
            task.finish(made);
        }
        INHERITED.remove();
        System.out.println("BUILDER|" + (virtual ? "virtual" : "platform") + "|starts=4|factory=7,8");
      }
    }

    private static final class Gate implements Runnable {
        final Object blocker = new Object();
        volatile boolean released;
        final boolean interrupt;
        Gate(boolean interrupt) { this.interrupt = interrupt; }
        public void run() {
            while (!released && !Thread.currentThread().isInterrupted()) LockSupport.park(blocker);
            require(Thread.interrupted() == interrupt && !Thread.currentThread().isInterrupted(), "park interrupt");
        }
        void awaitPark(Thread t) throws Exception {
            while (LockSupport.getBlocker(t) != blocker) {
                require(t.isAlive(), "worker stopped before park");
                Thread.yield();
            }
            require(!t.join(Duration.ZERO), "parked thread reported finished");
        }
    }

    private static void park() throws Exception {
        Gate a = new Gate(false), b = new Gate(true);
        Task first = new Task(true, null, a), second = new Task(true, null, b);
        Thread one = Thread.startVirtualThread(first);
        Thread two = Thread.startVirtualThread(second);
        a.awaitPark(one);
        b.awaitPark(two);
        Task peer = new Task(true, null, () -> {});
        Thread three = Thread.startVirtualThread(peer);
        peer.finish(three);
        require(three != one && three != two, "distinct peer");
        a.released = true;
        LockSupport.unpark(one);
        two.interrupt();
        first.finish(one);
        second.finish(two);
        require(LockSupport.getBlocker(one) == null && LockSupport.getBlocker(two) == null, "stale blockers");
        System.out.println("PARK|resumed=1|interrupted=1|peer=1");
    }

    private static final class Executor {
        static void run() throws Exception {
            try (ExecutorService service = Executors.newVirtualThreadPerTaskExecutor()) {
                Future<Thread> result = service.submit(() -> {
                    require(LOCAL.get() == null, "parent local leaked");
                    LOCAL.set(Thread.currentThread());
                    return Thread.currentThread();
                });
                Thread peer = result.get();
                require(peer.isVirtual() && peer != Thread.currentThread(), "executor peer");
                Thread next = service.submit(() -> {
                    require(LOCAL.get() == null, "previous task local leaked");
                    return Thread.currentThread();
                }).get();
                require(next.isVirtual() && next != peer, "thread per task");
            }
            System.out.println("EXECUTOR|tasks=2|distinct=true");
        }
    }

    private static void sleepAndMonitor() throws Exception {
        Object monitor = new Object();
        int[] phase = {0};
        Task task = new Task(true, null, () -> {
            synchronized (monitor) {
                synchronized (monitor) {
                    phase[0] = 1;
                    monitor.notifyAll();
                    while (phase[0] == 1) {
                        try { monitor.wait(); }
                        catch (InterruptedException wrong) { throw new AssertionError(wrong); }
                    }
                    require(Thread.holdsLock(monitor), "lost monitor");
                }
                require(Thread.holdsLock(monitor), "lost lock depth");
            }
            try {
                Thread.sleep(Duration.ofDays(1));
                throw new AssertionError("sleep completed without interruption");
            } catch (InterruptedException expected) {
                require(!Thread.currentThread().isInterrupted(), "sleep interrupt status");
                phase[0] = 3;
            }
        });
        Thread worker = Thread.startVirtualThread(task);
        synchronized (monitor) {
            while (phase[0] == 0) monitor.wait();
            phase[0] = 2;
            monitor.notifyAll();
        }
        while (worker.getState() != Thread.State.TIMED_WAITING) {
            require(worker.isAlive(), "worker stopped before sleeping");
            Thread.yield();
        }
        worker.interrupt();
        task.finish(worker);
        require(phase[0] == 3, "sleep cleanup");
        System.out.println("MONITOR|depth=2|sleep=interrupted");
    }

    public static void main(String[] args) throws Exception {
        Thread main = Thread.currentThread();
        LOCAL.set(main);
        require(args.length == 1, "one group required");
        switch (args[0]) {
            case "platform": Platform.run(); break;
            case "virtual": Virtual.run(); break;
            case "park": park(); break;
            case "monitor": sleepAndMonitor(); break;
            case "executor": Executor.run(); break;
            default: throw new IllegalArgumentException("unknown group");
        }
        require(Thread.currentThread() == main && LOCAL.get() == main && INHERITED.get() == null, "parent context");
        LOCAL.remove();
        System.out.println("THREAD_LIFECYCLE_OK|" + args[0]);
    }
}
