package classes.modern_test;

import java.util.ArrayDeque;
import java.util.concurrent.*;

/** D3. The caller supplies demand explicitly. No wall-clock delay or preferred scheduler winner. */
public final class ConcurrentRegression {
    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static void cancelled(Future<?> task) throws Exception {
        check(task.isDone() && task.isCancelled(), "cancelled state");
        try {
            task.get();
            throw new AssertionError("cancelled task produced a value");
        } catch (CancellationException expected) {}
    }

    private static void executor() throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        CountDownLatch started = new CountDownLatch(1), release = new CountDownLatch(1);
        boolean[] effects = new boolean[2];
        try {
            Thread caller = Thread.currentThread();
            Thread worker = pool.submit(() -> Thread.currentThread()).get();
            check(worker != caller, "inline execution");
            Object token = new Object();
            Future<Object> success = pool.submit(() -> token);
            check(success.get() == token && success.get() == token, "future result identity");
            check(success.isDone() && !success.cancel(true), "completed task state");
            RuntimeException cause = new IllegalStateException("original");
            Future<Object> failed = pool.submit(() -> { throw cause; });
            try {
                failed.get();
                throw new AssertionError("missing task failure");
            } catch (ExecutionException error) {
                check(error.getCause() == cause && !failed.isCancelled(), "failure identity");
            }
            Future<?> running = pool.submit(() -> {
                started.countDown();
                try {
                    release.await();
                } catch (InterruptedException expected) {
                    effects[0] = true;
                }
            });
            started.await();
            Future<?> queued = pool.submit(() -> { effects[1] = true; });
            check(queued.cancel(false) && running.cancel(true), "cancel pending and running tasks");
            cancelled(queued);
            cancelled(running);
            // This task can only execute after the interrupted task leaves the sole worker.
            CompletableFuture<Object> after = CompletableFuture.supplyAsync(() -> {
                check(Thread.currentThread() != caller && effects[0] && !effects[1], "cancellation effects");
                return token;
            }, pool);
            check(after.get() == token, "async result identity");
            pool.shutdown();
            check(pool.isShutdown(), "shutdown state");
            try {
                pool.submit(() -> token);
                throw new AssertionError("accepted work after shutdown");
            } catch (RejectedExecutionException expected) {}
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        System.out.println("EXECUTOR|worker=distinct|value=identical|cause=identical|cancelled=2|rejected=1");
    }

    /** Callbacks run only while the test pumps this executor. A task may enqueue its successor. */
    private static final class Pump implements Executor {
        final ArrayDeque<Runnable> work = new ArrayDeque<>();
        boolean active;
        public void execute(Runnable command) { work.addLast(command); }
        void drain() {
            active = true;
            try {
                while (!work.isEmpty()) work.removeFirst().run();
            } finally {
                active = false;
            }
        }
    }

    private static final class Probe implements Flow.Subscriber<Object> {
        final Pump executor;
        Flow.Subscription subscription;
        final ArrayDeque<Object> items = new ArrayDeque<>();
        Throwable error;
        int subscribed, completed, errors;
        boolean invalid;
        Probe(Pump executor) { this.executor = executor; }
        private void observe() {
            if (!executor.active || subscribed != 1 || completed + errors != 0) invalid = true;
        }
        public void onSubscribe(Flow.Subscription sub) {
            subscription = sub;
            subscribed++;
            observe();
        }
        public void onNext(Object item) { observe(); items.addLast(item); }
        public void onComplete() { observe(); completed++; }
        public void onError(Throwable value) { observe(); error = value; errors++; }
        void state(int count, int normal, int exceptional) {
            check(!invalid && subscribed == 1 && subscription != null && items.size() == count
                    && completed == normal && errors == exceptional, "subscriber outcome or executor");
        }
    }

    private static void flow() {
        Pump pump = new Pump();
        SubmissionPublisher<Object> publisher = new SubmissionPublisher<>(pump, 2);
        Probe first = new Probe(pump), second = new Probe(pump);
        publisher.subscribe(first);
        publisher.subscribe(second);
        check(first.subscribed == 0 && second.subscribed == 0, "onSubscribe bypassed executor");
        pump.drain();
        first.state(0, 0, 0);
        second.state(0, 0, 0);
        Object a = new Object(), b = new Object(), overflow = new Object();
        publisher.submit(a);
        publisher.submit(b);
        pump.drain();
        first.state(0, 0, 0);
        second.state(0, 0, 0);
        first.subscription.request(1);
        first.state(0, 0, 0);
        pump.drain();
        first.state(1, 0, 0);
        second.state(0, 0, 0);
        check(first.items.removeFirst() == a, "head identity");
        second.subscription.cancel();
        second.subscription.request(Long.MAX_VALUE);
        pump.drain();
        check(!publisher.isSubscribed(second), "cancelled subscriber retained");
        check(publisher.offer(overflow, null) >= 0, "remaining capacity");
        check(publisher.offer(new Object(), null) == -1, "drop without handler");
        publisher.close();
        pump.drain();
        first.state(0, 0, 0);
        first.subscription.request(1);
        pump.drain();
        first.state(1, 0, 0);
        check(first.items.removeFirst() == b, "second item skipped during close");
        first.subscription.request(1);
        pump.drain();
        first.state(1, 1, 0);
        check(first.items.removeFirst() == overflow, "tail identity");
        second.state(0, 0, 0);
        System.out.println("FLOW|delivered=3|dropped=1|cancelled=1|completed=1");
    }

    private static void terminal() throws Exception {
        Pump pump = new Pump();
        SubmissionPublisher<Object> publisher = new SubmissionPublisher<>(pump, 1);
        for (long bad : new long[] {0, -1}) {
            Probe invalid = new Probe(pump);
            publisher.subscribe(invalid);
            pump.drain();
            invalid.subscription.request(bad);
            pump.drain();
            invalid.state(0, 0, 1);
            check(invalid.error instanceof IllegalArgumentException && !publisher.isSubscribed(invalid),
                    "nonpositive request");
        }
        int[] accepted = {0};
        CompletableFuture<Void> consumption = publisher.consume(item -> accepted[0]++);
        pump.drain();
        check(consumption.cancel(false), "consumer cancellation");
        cancelled(consumption);
        publisher.submit(new Object());
        pump.drain();
        check(accepted[0] == 0 && !publisher.hasSubscribers(), "cancelled consumer still active");
        Probe waiting = new Probe(pump), late = new Probe(pump);
        publisher.subscribe(waiting);
        pump.drain();
        publisher.submit(new Object());
        RuntimeException cause = new IllegalArgumentException("stop");
        publisher.closeExceptionally(cause);
        publisher.close();
        publisher.subscribe(late);
        pump.drain();
        waiting.state(0, 0, 1);
        late.state(0, 0, 1);
        check(waiting.error == cause && late.error == cause && publisher.getClosedException() == cause,
                "exceptional close lost identity");
        System.out.println("TERMINAL|invalid=2|exception=identical|late=1|consume=cancelled");
    }

    public static void main(String[] args) throws Exception {
        check(args.length == 1, "one group required");
        if (args[0].equals("executor")) executor();
        else if (args[0].equals("flow")) flow();
        else if (args[0].equals("terminal")) terminal();
        else throw new IllegalArgumentException(args[0]);
    }
}
