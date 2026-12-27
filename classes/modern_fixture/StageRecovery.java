package classes.modern_test;

import java.util.concurrent.*;
import java.util.function.Function;

public final class StageRecovery {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    static final class Queue implements Executor {
        Runnable task;
        public void execute(Runnable command) {
            check(task == null);
            task = command;
        }
        void run() {
            Runnable command = task;
            task = null;
            command.run();
        }
    }

    private static final class Custom<T> extends CompletableFuture<T> {
        final Queue queue;

        Custom(Queue executor) {
            queue = executor;
        }

        public Executor defaultExecutor() { return queue; }
        public <U> Custom<U> newIncompleteFuture() { return new Custom<>(queue); }
    }

    public static void main(String[] args) throws Exception {
        check(CompletionStage.class.getMethod("exceptionallyCompose", Function.class).isDefault());
        check(CompletableFuture.class.getDeclaredMethod("exceptionallyCompose", Function.class)
            .getReturnType() == CompletableFuture.class);
        check(CompletableFuture.class.getDeclaredMethod("newIncompleteFuture").getTypeParameters().length == 1);
        System.out.println("LINKAGE|defaults=true|covariant=true|generic=true");

        Queue queue = new Queue();
        Custom<String> failed = new Custom<>(queue);
        Throwable failure = new IllegalArgumentException("bad");
        failed.completeExceptionally(failure);
        CompletionStage<String> original = failed;
        CompletionStage<String> recovered = original.exceptionallyComposeAsync(ex -> {
            check(ex == failure);
            return CompletableFuture.completedFuture("recovered");
        });
        check(recovered instanceof Custom<?> && !recovered.toCompletableFuture().isDone());
        queue.run();
        check("recovered".equals(recovered.toCompletableFuture().join()));
        check("ok".equals(original.exceptionallyCompose(ex -> CompletableFuture.completedFuture("ok"))
            .toCompletableFuture().join()));
        System.out.println("RECOVERY|source=true|subclass=true|executor=true|flattened=true");

        CompletableFuture<String> cancelled = new CompletableFuture<>();
        CompletableFuture<String> copy = cancelled.copy();
        check(cancelled.cancel(false) && !copy.isCancelled());
        try { copy.join(); throw new AssertionError(); }
        catch (CompletionException expected) { check(expected.getCause() instanceof CancellationException); }
        Custom<String> pending = new Custom<>(queue);
        int[] calls = new int[1];
        check(pending.completeAsync(() -> { calls[0]++; return "late"; }) == pending);
        pending.complete("early");
        queue.run();
        check(calls[0] == 0 && "early".equals(pending.join()));
        System.out.println("COPY|wrapped=true|lateSupplier=skipped");
    }
}
