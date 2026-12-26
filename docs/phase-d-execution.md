# D1 execution and memory model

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
