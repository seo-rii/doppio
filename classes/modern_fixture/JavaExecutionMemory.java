package classes.modern_test;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.VarHandle;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/** D1. Wait predicates and joins determine progress. Only the host watchdog bounds a stalled VM. */
public final class JavaExecutionMemory {
    private static final int ROUNDS = 16;
    private static final int WORKERS = 3;
    private static final int TICKETS = 16;
    private static final VarHandle CHANNEL;
    private static final VarHandle COUNTER;
    static {
        try {
            CHANNEL = MethodHandles.lookup().findVarHandle(JavaExecutionMemory.class, "channel", int.class);
            COUNTER = MethodHandles.lookup().findVarHandle(JavaExecutionMemory.class, "counter", int.class);
        } catch (ReflectiveOperationException error) {
            throw new AssertionError(error);
        }
    }

    private int channel;
    private int counter;
    private int payload;
    private volatile int signal;
    private volatile int acknowledgement;
    private final Object lock = new Object();
    private int ready;
    private boolean released;
    private int mask;

    private static void require(boolean valid, String message) {
        if (!valid) throw new AssertionError(message);
    }

    private interface Action {
        void run() throws Exception;
    }

    private static final class Worker extends Thread {
        private final Action action;
        private Throwable failure;
        private boolean finished;
        Worker(Action action) { this.action = action; }
        public void run() {
            try {
                action.run();
            } catch (Throwable error) {
                failure = error;
            } finally {
                finished = true;
            }
        }
        void finish() throws InterruptedException {
            join();
            require(!isAlive() && finished, "join returned before worker completion");
            if (failure != null) throw new AssertionError(failure);
        }
    }

    // All writes are plain. The start edge publishes the input and join publishes the result.
    private void startJoin() throws Exception {
        Worker worker = new Worker(() -> {
            require(payload == 37, "pre-start write");
            payload += 5;
        });
        payload = 37;
        worker.start();
        worker.finish();
        require(payload == 42, "post-join read");
        System.out.println("CASE|start-join|result=" + payload);
    }

    // No monitor or join publishes a round's payload to the receiver. The acknowledgement
    // prevents overwriting the payload until the preceding observation is complete.
    private void publish(boolean handle) throws Exception {
        Worker reader = new Worker(() -> {
            for (int i = 1; i <= ROUNDS; i++) {
                int seen;
                while ((seen = handle ? (int) CHANNEL.getAcquire(this) : signal) < i) Thread.yield();
                require(seen == i && payload == i * 17, "message publication");
                counter += payload;
                acknowledgement = i;
            }
        });
        reader.start();
        for (int i = 1; i <= ROUNDS; i++) {
            payload = i * 17;
            if (handle) CHANNEL.setRelease(this, i);
            else signal = i;
            while (acknowledgement < i) {
                if (!reader.isAlive()) {
                    reader.finish();
                    // The last acknowledgement may have arrived between the loop test and isAlive.
                    require(acknowledgement == i, "reader stopped without acknowledgement");
                    break;
                }
                Thread.yield();
            }
            require(counter == 17 * i * (i + 1) / 2, "acknowledgement did not publish the sum");
        }
        reader.finish();
        System.out.println("CASE|" + (handle ? "release-acquire" : "volatile")
            + "|rounds=" + acknowledgement + "|sum=" + counter);
    }

    private void arrive() throws InterruptedException {
        synchronized (lock) {
            ready++;
            lock.notifyAll();
            while (!released) lock.wait();
            require(Thread.holdsLock(lock), "monitor not reacquired");
        }
    }

    private void release(int count) throws InterruptedException {
        synchronized (lock) {
            while (ready != count) lock.wait();
            released = true;
            lock.notifyAll();
        }
    }

    private void tickets() throws Exception {
        Worker[] threads = new Worker[WORKERS];
        int[][] issued = new int[WORKERS][TICKETS];
        int[] winners = new int[WORKERS];
        AtomicInteger winner = new AtomicInteger();
        for (int i = 0; i < WORKERS; i++) {
            final int worker = i;
            threads[i] = new Worker(() -> {
                arrive();
                if (winner.compareAndSet(0, worker + 1)) winners[worker] = 1;
                for (int j = 0; j < TICKETS; j++) {
                    issued[worker][j] = (int) COUNTER.getAndAdd(this, 1);
                    Thread.yield();
                }
            });
            threads[i].start();
        }
        release(WORKERS);
        for (Worker t : threads) t.finish();
        int count = 0;
        boolean[] seen = new boolean[WORKERS * TICKETS];
        for (int i = 0; i < WORKERS; i++) {
            count += winners[i];
            for (int ticket : issued[i]) {
                require(ticket >= 0 && ticket < seen.length && !seen[ticket], "duplicate or lost ticket");
                seen[ticket] = true;
            }
        }
        int selected = winner.get();
        require(count == 1 && selected > 0 && selected <= WORKERS && winners[selected - 1] == 1,
            "exactly one compare-and-set must win");
        require(!winner.compareAndSet(0, 99) && winner.get() == selected, "failed CAS modified value");
        require(counter == seen.length, "atomic update total");
        for (boolean issuedOnce : seen) require(issuedOnce, "missing ticket");
        System.out.println("CASE|atomic-tickets|winner=" + selected + "|successes=" + count + "|tickets=" + counter);
    }

    private void mutualExclusion() throws Exception {
        Worker[] threads = new Worker[WORKERS];
        int[] visits = new int[WORKERS];
        for (int i = 0; i < WORKERS; i++) {
            final int worker = i;
            threads[i] = new Worker(() -> {
                arrive();
                for (int n = 0; n < TICKETS; n++) {
                    synchronized (lock) {
                        int before = counter;
                        Thread.yield();
                        require(Thread.holdsLock(lock) && before == counter, "overlapping monitor owners");
                        counter = before + 1;
                        visits[worker]++;
                        mask |= 1 << worker;
                    }
                }
            });
            threads[i].start();
        }
        release(WORKERS);
        for (Worker worker : threads) worker.finish();
        for (int n : visits) require(n == TICKETS, "lost worker progress");
        require(mask == 7 && counter == WORKERS * TICKETS, "monitor effects");
        System.out.println("CASE|mutual-exclusion|workers=" + mask + "|updates=" + counter);
    }

    private static long words(int high, int low) {
        return ((long) high << 32) | ((long) low & 0xffffffffL);
    }

    private static void longCas() {
        // Neither odd value fits into a JavaScript Number. Reconstruct the expected
        // value independently rather than reusing the object returned by get().
        AtomicLong slot = new AtomicLong(0x0123456789abcde1L);
        long expected = words(0x01234567, 0x89abcde1);
        long updated = words(0xfedcba98, 0x76543211);
        require(expected > (1L << 53) && updated < -(1L << 53), "wide test values");
        require(expected == slot.get() && updated == 0xfedcba9876543211L, "word assembly");
        boolean rejectHigh = !slot.compareAndSet(words(0x01234566, 0x89abcde1), updated);
        require(rejectHigh && slot.get() == expected, "incorrect high word accepted");
        boolean rejectLow = !slot.compareAndSet(words(0x01234567, 0x89abcde0), updated);
        require(rejectLow && slot.get() == expected, "incorrect low word accepted");
        require(slot.compareAndSet(expected, updated), "equal 64-bit value rejected");
        require(slot.get() == updated, "successful 64-bit update lost");
        require(slot.compareAndSet(0xfedcba9876543211L, expected), "reverse wide CAS rejected");
        require(slot.get() == 0x0123456789abcde1L, "wide restore lost");
        System.out.println("CASE|long-cas|reject-high=" + rejectHigh + "|reject-low=" + rejectLow
            + "|restored=" + Long.toHexString(slot.get()));
    }

    private static void referenceCas() {
        String first = new String("equal");
        String other = new String("equal");
        require(first != other && first.equals(other), "distinct equal objects required");
        AtomicReference<String> ref = new AtomicReference<>(first);
        require(!ref.compareAndSet(other, null) && ref.get() == first, "CAS used value equality");
        require(ref.compareAndSet(first, other) && ref.get() == other, "replacement identity");
        require(!ref.compareAndSet(first, null) && ref.get() == other, "stale identity accepted");
        require(ref.compareAndSet(other, null) && ref.get() == null, "reference clear");
        require(ref.compareAndSet(null, first) && ref.get() == first, "null CAS");
        System.out.println("CASE|reference-cas|distinct=true|stale=rejected|null=restored");
    }

    // No method calls, waits, yields or harness callbacks inside either loop.
    // Whichever participant starts first must let the other one progress.
    private void produce() {
        for (int i = 1; i <= 4; i++) {
            payload = 3 * i;
            signal = i;
            while (acknowledgement != i) { }
        }
    }

    private void consume() {
        for (int i = 1; i <= 4; i++) {
            while (signal != i) { }
            counter += payload;
            acknowledgement = i;
        }
    }

    private void progress() throws Exception {
        Worker reader = new Worker(this::consume);
        reader.start();
        produce();
        reader.finish();
        require(signal == 4 && acknowledgement == 4 && counter == 30, "call-free exchange");
        System.out.println("CASE|call-free-progress|rounds=" + acknowledgement + "|sum=" + counter);
    }

    private void singleNotify() throws Exception {
        Worker worker = new Worker(() -> {
            synchronized (lock) {
                synchronized (lock) {
                    ready = 1;
                    lock.notifyAll();
                    while (!released) lock.wait();
                    require(Thread.holdsLock(lock) && payload == 40, "wait predicate or monitor visibility");
                    payload++;
                }
                require(Thread.holdsLock(lock), "wait lost recursive monitor depth");
                payload++;
            }
            require(!Thread.holdsLock(lock), "monitor still owned after both exits");
        });
        worker.start();
        synchronized (lock) {
            while (ready == 0) lock.wait();
            payload = 40;
            released = true;
            lock.notify();
            require(payload == 40, "notify transferred ownership before unlock");
        }
        worker.finish();
        require(payload == 42, "single waiter effect");
        System.out.println("CASE|wait-notify|depth=2|result=" + payload);
    }

    private void interruptWait() throws Exception {
        Worker worker = new Worker(() -> {
            synchronized (lock) {
                ready = 1;
                lock.notifyAll();
                try {
                    for (;;) lock.wait();
                } catch (InterruptedException expected) {
                    require(Thread.holdsLock(lock), "interruption before reacquiring monitor");
                    require(!Thread.currentThread().isInterrupted(), "wait must consume interrupt status");
                    require(payload == 41, "interrupt did not observe protected write");
                    payload++;
                } finally {
                    counter++;
                }
            }
        });
        worker.start();
        synchronized (lock) {
            while (ready == 0) lock.wait();
            payload = 41;
            worker.interrupt();
            require(counter == 0, "interrupted worker resumed inside locked section");
        }
        worker.finish();
        require(payload == 42 && counter == 1, "wait interrupt cleanup");
        System.out.println("CASE|wait-interrupt|result=" + payload + "|finally=" + counter);
    }

    private void cancel() throws Exception {
        FutureTask<Integer> cancelled = new FutureTask<>(() -> {
            synchronized (lock) {
                ready = 1;
                lock.notifyAll();
                try {
                    for (;;) lock.wait();
                } catch (InterruptedException expected) {
                    if (Thread.holdsLock(lock) && !Thread.currentThread().isInterrupted()) payload = 42;
                    return 7;
                } finally {
                    counter++;
                }
            }
        });
        Worker worker = new Worker(cancelled::run);
        worker.start();
        synchronized (lock) {
            while (ready == 0) lock.wait();
            require(cancelled.cancel(true), "running task cancellation rejected");
        }
        worker.finish();
        require(cancelled.isCancelled() && cancelled.isDone() && !cancelled.cancel(true), "cancel state");
        require(payload == 42 && counter == 1, "cancel did not interrupt and clean up");
        try {
            cancelled.get();
            throw new AssertionError("cancelled value escaped");
        } catch (CancellationException expected) {
            System.out.println("CASE|task-cancel|result=cancelled|finally=" + counter);
        }
    }

    private void preInterruptedSleep() throws Exception {
        Worker worker = new Worker(() -> {
            Thread current = Thread.currentThread();
            current.interrupt();
            require(current.isInterrupted(), "pre-sleep interrupt was lost");
            try {
                Thread.sleep(0L);
                throw new AssertionError("pre-interrupted sleep returned normally");
            } catch (InterruptedException expected) {
                require(!current.isInterrupted() && !Thread.interrupted(), "sleep left pending status");
                payload = 42;
            } finally {
                counter++;
            }
        });
        worker.start();
        worker.finish();
        require(payload == 42 && counter == 1, "pre-interrupted sleep cleanup");
        System.out.println("CASE|pre-interrupted-sleep|cleared=true|finally=" + counter);
    }

    private void completion() throws Exception {
        Object value = new Object();
        FutureTask<Object> ok = new FutureTask<>(() -> { payload = 42; return value; });
        Worker success = new Worker(ok::run);
        success.start();
        require(ok.get() == value && payload == 42, "completion visibility or identity");
        success.finish();
        require(ok.isDone() && !ok.cancel(false) && !ok.isCancelled(), "completed task cancelled");
        IllegalStateException cause = new IllegalStateException("expected");
        FutureTask<Object> bad = new FutureTask<>(() -> { throw cause; });
        Worker failure = new Worker(bad::run);
        failure.start();
        try {
            bad.get();
            throw new AssertionError("failed task returned a value");
        } catch (ExecutionException expected) {
            require(expected.getCause() == cause, "failure identity changed");
        }
        failure.finish();
        require(bad.isDone() && !bad.isCancelled(), "failed task lifecycle");
        System.out.println("CASE|task-completion|result=" + payload + "|cause=identical");
    }

    public static void main(String[] args) throws Exception {
        require(args.length == 1, "one execution group required");
        if (args[0].equals("memory")) {
            new JavaExecutionMemory().startJoin();
            new JavaExecutionMemory().publish(false);
            new JavaExecutionMemory().publish(true);
            new JavaExecutionMemory().tickets();
            new JavaExecutionMemory().mutualExclusion();
            longCas();
            referenceCas();
            System.out.println("EXECUTION_MEMORY_OK|memory|7");
        } else if (args[0].equals("control")) {
            new JavaExecutionMemory().singleNotify();
            new JavaExecutionMemory().interruptWait();
            new JavaExecutionMemory().cancel();
            new JavaExecutionMemory().completion();
            new JavaExecutionMemory().preInterruptedSleep();
            System.out.println("EXECUTION_MEMORY_OK|control|5");
        } else if (args[0].equals("progress")) {
            new JavaExecutionMemory().progress();
            System.out.println("EXECUTION_MEMORY_OK|progress|1");
        } else throw new IllegalArgumentException("unknown execution group");
    }
}
