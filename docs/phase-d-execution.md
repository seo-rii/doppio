# D1–D4 execution, concurrency and cleanup

D1 covers selected JVM-010 obligations from the
[remaining compatibility plan](remaining-compatibility.md).
Each Java 21 and 25 run uses the matching locked compiler and native JVM.
The same class files run on Node and Chromium. A run supplies evidence only
for the inputs, hosts, runtime and outcomes recorded in its ledger.

## Execution model

Within one Doppio VM the runnable Java threads share a JavaScript heap.
The [thread pool](../src/threadpool.ts) queues runnable threads, dispatches
the head via BrowserFS `setImmediate` and rotates the queue using weighted
round robin. A thread leaving the runnable set is removed from that queue.
The [execution loop](../src/threading.ts) charges each interpreted instruction,
each entire compiled trace and each native or internal frame against a
per-thread budget. The responsiveness target adjusts later budgets up to
65,536 dispatches. A trace finishes at a resumable boundary, even if it
takes the last turn over budget. Only a runnable queue head with work
left can expire its quantum. Call-free loops therefore yield to peers
without requiring an explicit call to `Thread.yield` or a fixed winner.

On Node the CLI runs on its process event loop. Chromium executes the browser
bundle through a separate Playwright context for each cell. On both hosts,
`Thread.yield` suspends the current guest thread and requests a later callback.
The fixture uses this as an opportunity to schedule work. It never depends on
one call transferring control to another particular thread.

[Monitor](../src/Monitor.ts) records the owner, reentrancy count and wait
set. Waiting drops ownership and saves the depth. Normal notification and
interruption both require the waiter to regain ownership before Java resumes.
The tests use guarded predicates and set them under the same lock as the
corresponding wait. A notification therefore cannot serve as an unprotected
readiness flag. The interruption path must clear the status and execute
cleanup once.

[VarHandle storage](../src/VarHandleStorage.ts) performs the selected field
read, update and write synchronously in the host turn. The probe observes
ordinary payload writes across volatile and release/acquire publication,
using acknowledgement in the opposite direction before the next write.
This tests effects visible to guest threads. A single JavaScript agent
does not exercise hardware-level weak memory or shared-memory workers.

## Required observations

| Case | Required effects |
| --- | --- |
| start-join | The child observes a plain write made after its construction, before start. The parent observes the child's plain result after join. |
| volatile | Sixteen sequential publications and acknowledgements preserve every payload and running sum. |
| release-acquire | The same protocol uses an instance-field VarHandle release store and acquire read. |
| atomic-tickets | Three workers contend for one AtomicInteger CAS. Any one may win. Every VarHandle get-and-add ticket from 0 to 47 appears exactly once. A failed CAS preserves the winner. |
| mutual-exclusion | All three workers make progress through a notify-all barrier. Monitor ownership and protected state survive a yield, and all 48 increments occur. |
| long-cas | Independently assembled, odd positive and negative long values with magnitude above 2^53 compare by all 64 bits. Changes to only the high word or only the low bit must fail without writing. Forward and reverse CAS restore the original value. |
| reference-cas | Distinct equal strings do not satisfy reference CAS. The replacement identity, rejected stale identity, null transition and restoration are all observed. |
| wait-notify | A single waiter regains both levels of a reentrant monitor and observes the protected payload after notification. |
| wait-interrupt | The waiter catches InterruptedException while owning the monitor, observes cleared status and runs cleanup once. |
| task-cancel | Cancelling an already running FutureTask interrupts its waiter, executes cleanup once and prevents publication of the computed result. |
| task-completion | Successful get publishes the exact object and prior writes. The failed task preserves cause identity. Both become terminal. |
| pre-interrupted-sleep | A worker interrupts itself. A zero-duration sleep must throw InterruptedException, clear the status and execute cleanup once. Elapsed time is never inspected. |
| call-free-progress | Two short volatile polling loops exchange four messages without invoking other methods, waiting on a monitor, sleeping or explicitly yielding. Each message must be acknowledged before the producer proceeds. The received sum must be 30. |

The runner accepts different CAS winners across executions and preserves
the observed values in each cell. Outcomes require no wall-clock delays,
fixed acquisition order, prescribed worker priority or observed distribution.
The host watchdog records stalled executions as failures. The finite profile
does not prove fairness, preemption of arbitrary bytecode loops, all racy
outcomes, C3's full VarHandle mode matrix, C4's concurrent bootstrap linkage,
virtual threads, host blocking I/O or the wider concurrent libraries.

## Reproduction

After preparing the pinned JDKs, CLI, browser release and Chromium, run from
the committed checkout

```sh
node --test ci/java_execution_memory_contract_test.mjs
node ci/java_execution_memory_test.mjs --browser
```

The [fixture](../classes/modern_fixture/JavaExecutionMemory.java) has memory,
control and progress groups. The [runner](../ci/java_execution_memory_test.mjs)
requires 20 cells and 80 outcomes. Each release runs all 13 cases on the
native JVM, Node and Chromium, then repeats the progress case on Node with
`-Xint`. The default Node and browser runs leave JIT compilation enabled.
This does not establish which paths were ultimately compiled. The driver byte
hashes bind the inspected no-call loops and all emitted companion classes
to the locked compilers. The runner checkpoints
raw commands, outputs, emitted class hashes and host evidence to
`build/java-execution-memory-results.json`. A failed compilation or run
cannot count as a successful cell.

## D2 thread creation, suspension and termination

The [bootstrap loader](../src/ClassLoader.ts) adds the modern entry points to
the retained `Thread`, `Executors` and `ExecutorService` classes.
[Thread builders](../classes/modern_classlib/java/lang/Thread$DoppioBuilders.java)
copy settings into each factory, including its independent naming counter.
The inheritance option controls the copy of the parent's inheritable locals
when the thread is constructed.

Each [virtual thread](../classes/modern_classlib/java/lang/Thread$DoppioVirtual.java)
has its own guest stack, daemon status and thread-local state. Its target
can run only on that stack and only once. While a thread waits or parks,
the dispatcher can run another stack. The VM distinguishes timed sleep
and timed parking from indefinite waits when reporting Java thread state.
The [per-task executor](../classes/modern_classlib/java/util/concurrent/DoppioPerTaskExecutor.java)
tracks active threads until their tasks leave the execution wrapper.

[ThreadLifecycle](../classes/modern_fixture/ThreadLifecycle.java) checks
platform and virtual builders, factory names, disabled inheritance, direct
`run()` on an unstarted virtual thread, zero-duration joins and rejected
restarts. Two parked tasks retain distinct blockers and locals while a third
completes. One resumes by permit, the other by interruption. Separate groups
check recursive monitor reacquisition, interrupted sleep and two distinct
virtual executor tasks. This shows observable progress and identity on the
guest scheduler. It leaves carrier mounting, general pinning behavior,
parallel host execution and blocking I/O integration with F open.

## D3 concurrent libraries and scoped bindings

[ConcurrentRegression](../classes/modern_fixture/ConcurrentRegression.java)
runs three groups on both releases. A single-worker executor must publish
the original result and failure objects, interrupt a running task, suppress
a cancelled queued task and reject submission after shutdown. The publisher
groups use an executor drained by the fixture so that demand, delivery and
terminal events can be inspected separately.

[SubmissionPublisher](../classes/modern_classlib/java/util/concurrent/SubmissionPublisher.java)
serializes callbacks per subscriber and releases its monitors before
calling user code. Normal close preserves buffered items until demand
arrives. Exceptional close discards them. The tests check item identity,
overflow, subscriber and consumer cancellation, nonpositive requests,
completion and failure identity for both existing and late subscribers.

Only the Java 25 profile includes the final
[ScopedValue](../classes/modern_classlib/java/lang/ScopedValue.java) API.
Immutable carriers retain earlier mappings. A per-thread scope chain
selects the newest matching key by identity and distinguishes a bound null
from an absent key. Both `run` and `call` restore the previous context in
`finally`. [ScopedValueRegression](../classes/modern_fixture/ScopedValueRegression.java)
checks fallback behavior, nested rebinding, success and abrupt exits, and
explicit carrier reuse on a child thread without implicit inheritance.
Structured task scopes, arbitrary subscriber races and the full executor
and concurrent-library contracts remain outside this evidence.

### Immediate Future observations

[Future](../classes/modern_classlib/java/util/concurrent/Future.java)
adds the four `Future.State` constants and default implementations of
`state()`, `resultNow()` and `exceptionNow()`. A running task returns
`RUNNING` and rejects both value queries without calling `get()`. For a
completed task the defaults distinguish cancellation, a successful result
including null, and the cause of a failed computation. A completed read
that throws `InterruptedException` is retried and restores the caller's
interrupt status before returning or propagating an exception.

[FutureObservations](../classes/modern_fixture/FutureObservations.java)
checks these methods through `Future` and concrete task references. The
four outputs cover `FutureTask`, `CompletableFuture` including a restricted
minimal stage, a custom interruptible implementation and an executor that starts
a virtual thread per task. The tests check object identity, exception
identity and zero blocking reads before completion. They leave races
between completion and cancellation and optimized overrides in other
implementations open.

Run `node ci/java_library_extensions_test.mjs` to reproduce this and the
[E1 map-backed set checks](phase-e-libraries.md#sets-backed-by-sequenced-maps).
The [runner](../ci/java_library_extensions_test.mjs) pins source and class
tree hashes and sends the same compiled inputs to the native JVM, Node
and Chromium for each release. The run with runtime SHA-256
`16f3da85f2d29efbef45b17ee3e16a0eb05780e13aa9ca48b17b2fbab2b83129`
passed all six Future cells with 24 outcomes. The two drivers together
recorded 12 cells and 48 outcomes in
`build/java-library-extensions-results.json`. These are separate from
the original D3 gate below.

## D4 references and cleanup

The retained reference overlay compares the referent field directly for
`refersTo` and clears it before attempting queue insertion, including for
an unregistered reference. [ReferenceLifecycle](../classes/modern_fixture/ReferenceLifecycle.java)
checks weak and phantom identity, one-shot insertion, interrupted removal
and reuse of the queue. Cleaner checks cover recursive cleanup, the original
failure object, a single claim among four competing callers, and startup
of the custom factory's daemon.

[Cleaner](../classes/modern_classlib/java/lang/ref/Cleaner.java) claims an
action under the ticket lock and retires the registration before invoking
the action outside the lock. The VM attaches the
[cleanup queue](../src/CleanerQueue.ts) to the daemon before starting it.
A host `FinalizationRegistry` callback can wake that daemon. Guest code
runs the action. Termination disarms pending registrations, including when
halt precedes the daemon's first request for work.

The D4 gate uses explicit operations only. In a separate experiment with
host GC requests enabled, Node and Chromium each observed one automatic
action on the factory-created guest daemon after the driver released the
owner and ticket. Neither experiment contributes a gate outcome. There is
no delivery deadline. The original implementation still held ordinary
referents strongly. The following work replaces that behavior.

### Weak and phantom processing

On supported hosts, the [per-VM processor](../src/ReferenceProcessing.ts)
uses weak links to the wrapper and its target. The host registry signals
a guest daemon, which performs ReferenceQueue insertion and notification.
An explicit clear unregisters pending delivery. A reachability fence
performs a host use of its argument. Legacy direct-buffer cleaners keep
their own action registration and cannot receive a second daemon delivery.

Run `node --test ci/reference_processing_test.cjs` to check registration,
clear, delivery and shutdown with controlled host callbacks. The separate
`node ci/java_reference_collection_test.mjs` diagnostic records native,
Node and Chromium observations for both releases under explicit host GC
requests. Inspect `build/java-reference-collection-results.json`. An
inconclusive run is not evidence of automatic release. Atomic tracing of
a complete Java object graph, general fence equivalence and delivery by
a deadline remain open.

### Soft references under allocation pressure

On hosts with `WeakRef` and `FinalizationRegistry`, the
[reference processor](../src/ReferenceProcessing.ts) gives each VM a
soft-reference retention budget. A weak map from live wrappers to their
referents lets the host collect an abandoned wrapper even when its
referent points back to it. A successful `SoftReference.get()` renews
recency. Reading the field for `refersTo` does not. The processor evicts
the least recently used entries beyond 2,048 wrappers or 16 MiB of
direct typed-array referents. Each wrapper consumes budget, including
aliases. An individual root larger than the byte budget receives no
extra retention.

After the first soft registration, [array construction](../src/ClassData.ts)
reports new typed-array buffers of at least 64 KiB. The processor counts
their bytes until host finalization reports their release. Reaching
32 MiB of outstanding demand or calling [`throwNewException`](../src/threading.ts)
for `OutOfMemoryError` drops that VM's protection.
A strong owner can still keep a referent alive. Collection and automatic
queue delivery depend on actual host reachability. Explicit clear retires
the registration and pending notification. Neither a budget crossing
nor an allocation error generates a queue entry.

The byte counters cover selected backing buffers. They cannot measure
arbitrary object graphs or ensure that all softly reachable objects have
been cleared before an allocation error. Hosts without both weak-link
primitives keep the ordinary strong field. They provide no automatic
soft-reference processing.

```sh
node --test ci/soft_reference_test.cjs
node ci/java_soft_reference_test.mjs
```

[SoftReferenceLifecycle](../classes/modern_fixture/SoftReferenceLifecycle.java)
checks explicit clear and enqueue, an unregistered wrapper and a race
among three platform and three virtual threads. Two separate observations
exercise an abandoned cycle and a 12 MiB target while 32 MiB of other
touched arrays stay live. The latter checks two registered soft aliases,
one unregistered soft alias, weak and phantom delivery, a detached
wrapper and a strongly owned control. The native pressure run uses a
44 MiB heap with Serial GC and `-XX:NewRatio=5`. Node requests
collection via exposed GC and Chromium uses DevTools. Missing delivery
during the observation window is inconclusive. A wrong identity,
premature delivery, duplicate or guest error fails the check.

At `f5a19432d00ef84c0da00ac85161e773872cd928` the original 36 D4
cells passed, all six weak and phantom observations completed and the
[new diagnostic](../ci/java_soft_reference_test.mjs) recorded 12 control
cells and 12 completed observations in
`build/java-soft-reference-results.json`. Automatic collection remains
outside the gate counts below.

## Shared D1–D4 verification

All four gates passed on clean implementation
`b9f9bec67c4d8422fbe1d0468c7f3b777de85d43`. Each cell runs one group on
one host and release. The counts include D1's two extra interpreter runs
and D3's Java 25-only group of five scoped-value observations.

| Gate | Execution cells | Outcomes | Raw ledger under `build/` |
| --- | ---: | ---: | --- |
| D1 | 20 | 80 | `java-execution-memory-results.json` |
| D2 | 30 | 30 | `java-thread-lifecycle-results.json` |
| D3 | 21 | 33 | `java-concurrent-libraries-results.json` |
| D4 | 36 | 36 | `java-reference-lifecycle-results.json` |
| Total | 107 | 179 | |

The same implementation passed 88 runtime tests, 22 D1–D4 contract tests,
three VM regressions, 29 overlay unit tests and 14 overlay source checks.
The compiler bootstrap smoke produced the same 46-class JAR twice. The
four retained Java 9 fixtures for Cleaner and SubmissionPublisher gave
identical output on the Java 17 reference JVM, Node and Chromium.

The ten case-based C7 ledgers covered 414 cases, 84 execution cells and
1,242 outcomes. The three sealing runs were checked separately. These
results belong to the revision above. They do not cover the full compiler
workload or establish general Java SE compatibility.

- Runtime SHA-256 `87af63bf14b3f39cff0ceb040902dcf62c71e2af83c9be9ddca4e043f94a19be`
- Independent replay summary SHA-256 `1e09eedeb65f655be1d2e2dd25f2c6b4121af7d0c4d8a75600a24adb33f4da7b`

To repeat the four D gates on a clean checkout with the locked toolchains,
release CLI, browser bundle and Chromium prepared, run these commands.
The package scripts require `--browser` on each hosted runner.

```sh
set -e
for gate in execution-memory thread-lifecycle concurrent-libraries reference-lifecycle
do
  yarn "ci:${gate}:test"
  yarn "ci:${gate}"
done
```
