# java.util compatibility checks

Build the release CLI, browser and compiler projection, then prepare the pinned
JDKs before running these checks. Each fixture runs unchanged on its reference
JDK, Node and Chromium.

## Collections, scanning and locks

`node ci/java_util_basics_test.mjs` compares Java 21 and 25 collection factories,
generator-based shuffling, summary statistics initialization, exception causes,
identity strings, XML properties, module-aware bundles, locale providers, lock
stamps, blockers and delayed queues. The Java 25 inventory probes compare
currency and zone streams with the available data on each host. Currency,
timezone and locale versions can differ across SDKs.

The scanner cases cover file, path, stream and channel charset constructors,
resource closure, token consumption, regular expression groups, empty matches
over surrogate pairs and interference from another scan or a stream callback.
Streams check the scanner's modification count before traversal and after
each consumer, including short-circuit operations. Setting the current locale
or radix again leaves an active traversal valid. As with the reference scanner,
these checks are best effort and do not make concurrent access thread-safe.
Named module bundle lookup constrains resources and classes to the supplied
module. It does not yet provide complete service-provider lookup or module
cache sharing.

The concurrent map view retains the final methods that the JDK itself inherits
from its internal collection view. The public `Set` declarations of the same
methods do not carry the final modifier. Only `removeAll` lost finality in the
underlying collection view.

## ZIP codecs

`node ci/java_util_zip_test.mjs` verifies direct and heap buffer transfers,
dictionary negotiation, mixed array and buffer APIs, reset, malformed input,
read-only destinations and local ZIP timestamps. Java 25 also exercises
automatic closure. The adapters stage bytes for the retained pako streams,
so large direct buffers require extra heap space and input must remain
unchanged until consumption. Compression ratios and exact compressed bytes
can vary between implementations.

## Multi-release archives

`node ci/java_util_jar_test.mjs` creates archives with and without an active
Multi-Release attribute, including version-only resources, future versions
and metadata that must stay hidden. Both editions compare base and explicit
views, logical and physical entry names, byte access and stream contents.
Explicit version lookups scan the archive directory. The separate classpath
loader retains its own runtime version policy.

## Logging

Run `node ci/java_util_logging_test.mjs` for Java 21 and 25 native, Node and Chromium comparisons. The fixture covers nanosecond timestamps and legacy millisecond writes, 64-bit thread IDs, bundle and throwable dispatch, property merges, listener registration and removal, and actual log file rotation with small and large limits.

Updates install merged properties and refresh existing logger levels. Live replacement of handler graphs and serialization across different JDK versions remain unverified. The long rotation counter tracks bytes written since opening. The retained opener measures pre-existing append files with a 32-bit counter, so starting sizes of 4 GiB or more can wrap. On hosts without a native file-lock implementation, the handler uses its exclusive file creation fallback. Existing lock files are not treated as acquired.

## Fork/join tasks

Run `node ci/java_util_joins_test.mjs`. Timed joins use the retained task's completion protocol, catching cancellation and exceptional completion while preserving the distinction between interruptible and uninterruptible waits. The task adapters implement RunnableFuture and interrupt running computations on cancellation. Custom workers use the supplied thread group and can clear thread locals at creation and after top-level execution. Tests cover running and cancelled work on custom workers, inheritance, timed waits, Java 25 runnable overloads and checked failures. Timing and scheduling can vary across hosts.

## Fork/join pools

Run `node ci/java_util_pools_test.mjs`. The extended constructor applies the maximum, minimum runnable count, saturation policy and idle duration to worker compensation and parking. The retained pool creates workers on demand and does not prestart a core set. Parallelism changes rebase the packed worker counts using a compare-and-set loop. Lazy submissions publish work without signalling a worker, so callers need an active worker or another source of progress.

Comparisons exercise invalid bounds, active and pending work, nested local submission, managed blocking at the replacement limit and shutdown rejection for lazy submissions. Direct external submissions to a closed pool continue to follow the retained pool's rejection policy. Java 25 can accept such a submission on a previously used queue. Exact retirement order, idle timing and concurrent resize races remain unverified.

## Scheduling

`node ci/java_util_scheduling_test.mjs` compares Java 25 delayed callable and runnable work, both recurring modes, failure and cancellation, interrupt-preserving bulk invocation, default and custom timeouts, and graceful and cancelling shutdown. A lazy per-pool timer dispatches enabled tasks to the owning worker pool. Fixed-rate tasks retain the previous deadline while fixed-delay tasks measure from completion. A timeout without a custom callback cancels the computation. A callback can complete the task before the runner is interrupted.

The pending count reflects timers awaiting dispatch. Reference counts are estimates and can lag publication. Delays use host clocks and the VM's cooperative scheduling. Timeout callbacks share the pool's timer thread, so long-running callbacks can delay subsequent dispatch. The tests establish a set of observable lifecycle outcomes and do not establish scheduler fairness or hard real-time guarantees.
