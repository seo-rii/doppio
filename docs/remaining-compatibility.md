# Remaining compatibility execution plan

The maintainer approved this order after the selected C7d5 exit:
public Class-File verifier and sealing reconciliation, then bundles D, E, F
and G from the [roadmap](compatibility-roadmap.md). Stay on `modern`; preserve
the existing native, Node, Chromium and language-consumer evidence. Implement,
verify, document and commit independently reviewable units in this order.

This is an execution backlog, not a completion claim or percentage. A profile
is complete only after its actual required inputs, implementation and host
results are checked. A finite profile does not discharge a broader package
or source contract. Earlier passing receipts are historical when sources or
runtime inputs change; failed runs remain available and are not waived.

## Scope and retained decisions

- Java25 final features remain the target, with Java21 as the intermediate
  workload profile. Preview/incubator features are not added to this baseline.
- Node and Chromium are separate required hosts. Keep genuine compiler input,
  runtime hashes, failure outcomes and effect/identity assertions.
- Hosted javac21/25, additional server applications, other operating systems
  and browsers are still outside the separately approved workload.
- Repository implementation and CI changes are in scope. This approval does
  not deploy or replace shared production infrastructure.
- An unavailable host capability is an explicit unresolved requirement, not
  a successful implementation or automatic specification exemption.

## Ordered worklist

| Order | Work unit | Required exit and dependencies | Status |
| --- | --- | --- | --- |
| C7e1 | Public verifier phase ordering | Native parser errors versus bytecode errors; bridge-method applicability; major49 inference limitation and major50 failover; core-class exemptions; byte/model/context and multi-error controls. Never use successful class definition as a library verification verdict. | Selected exit passed on the upstream revision. Nine hosted checks covered 265 cases and 795 outcomes. |
| C7e2 | Public parser and legacy counter breadth | Assess native CP/member/attribute framing, names, duplicates, version and lazy inflation boundaries systematically. Reconcile old-major unreachable/high-slot counters against the native writer. Keep parser laziness, structural rejection and bytecode verification distinct. | Selected exit passed for 127 parser inputs and 22 writer probes. General malformed input coverage remains open. |
| C7e3 | Public sealed topology | Reconcile all195 native sealed public types as a separate source, permitted-subclass, reflection and actual implementation-derivation contract. Matching220 nominal binary declarations or changing reflection flags alone is insufficient. | Selected exit passed for 195 sealed types, 241 public edges, source and loader checks and 18 factory products. Private implementations differ. |
| D1 | Execution and memory model | Document and test scheduling, synchronization, visibility/atomics, cancellation and completion on both hosts. Tests must not demand one arbitrary nondeterministic order. Owns JVM-010; preserve C3/C4's memory-order boundaries until discharged. | Selected exit passed, 20 cells and 80 outcomes. Single-agent dispatch leaves wider memory-model questions open. |
| D2 | Thread lifecycle and virtual threads | Builders/start, join/interrupt, sleep/park, thread-local state, monitor and executor interactions. Genuine virtual-thread lifecycle must not be replaced by an `isVirtual` flag. Depends on D1; blocking-I/O integration requires F. | The original 30 cells cover lifecycle. F2 exercises interrupted blocking HTTP sends with another virtual thread still progressing. Pinning, other blocking operations and metadata remain open. |
| D3 | Concurrent libraries and ScopedValue | Executors/futures/publisher demand and cancellation; nested binding/carrier composition, success/failure restoration and per-thread isolation. Owns LIB-003, without recounting D1/D2 mechanics. | The original 21 cells and 33 outcomes are separate from six new Future state, value, exception and interrupt cells. General executor and subscriber races remain open. |
| D4 | Reachability and cleaner lifecycle | Reference processing, cleanup ownership, cancellation and resource lifetime. Owns LIB-004; resolve host reachability and F's I/O dependencies before claiming completion. | 36 explicit lifecycle cells passed. Weak, soft and phantom queue delivery and direct-buffer cleanup use guest daemons. Soft retention follows a VM-local budget. Collection timing and full-heap pressure remain open. |
| E1 | Sequenced collections | Related List/Set/Map and reversed/view/update contracts with values, identities and exceptions. Owns LIB-001. | 48 live view cells plus six cells for sequenced map-backed sets cover both releases. Arbitrary wrapper composition and cross-JDK serialization remain open. |
| E2 | Streams and collectors | Sequential pipelines, short-circuiting, stateful operations, resource closure and collector contracts. Parallel execution requires D's model and its own evidence. Owns LIB-002. | 48 retained cells cover the selected pipelines. A Java 25 comparison exercises ordered parallel gatherer combination on sized sources. General cancellation, unbounded inputs and host parallel execution remain open. |
| E3 | Core and data libraries | Group math, time, formatting, random, charset/Unicode/locale and security families by actual shared contracts. Specify data-version and serialized/seeded-vector policies; arbitrary random-byte equality is not evidence. Owns LIB-008. | 48 of 48 matched with VM-wide Java 21 and 25 profiles. Broader locale, serialization and provider coverage remains open. |
| F1 | Host capability and file/channel contracts | Separate Node/Chromium capability inventory; providers, attributes, links, walking/globs, secure operations, channels and resource lifetime. Owns LIB-005; resolve any D blocking-I/O dependency. | 30 of 30 matched after adding InMemory link support. Secure operations, mapping and general lifetime integration remain open. |
| F2 | Networking and transport | Protocol/transport, asynchronous lifetime and specified errors, with per-host feasibility and D's scheduling/cancellation model. Owns LIB-006. | 30 HTTP comparisons include demand, uploads and cancellation. Separate tests cover Chromium HTTP/2, opt-in WebSockets, [TCP channels](tcp-channels.md), [UDP channels](udp-loopback.md) and selectable VM pipes. Additional probes exercise IPv6 loopback, scoped multicast and [TLS handshakes](tls-loopback.md). Raw browser sockets, non-loopback transports and broader TLS metadata remain open. |
| F3 | Processes and management | Process, management and diagnostics contracts with explicit platform capabilities and lifecycle/error evidence. Owns LIB-009. | 24 process and platform thread checks passed. VM halt now closes pending pipes and stops direct children. Child launch requires an opt-in Linux Node grant. Chromium cannot launch children. |
| F4 | Foreign-interface feasibility and implementation | Decide supported Node/browser arenas/segments, lifetime/confinement, layouts and controlled downcall/upcall ABI. Existing JS native bindings are not general JNI/foreign-linkage evidence. Owns LIB-010. | Java 25 comparisons cover live arrays, typed copies, layout handles, scoped addresses, strings and scalar WebAssembly calls. Linux Node tests also cover [JNI, pthread attachment, shared direct buffers and libffi](jni.md) with real shared libraries. Tests include aggregate returns, variadic arguments and callbacks. Unrestricted pointers, retained native callbacks and additional platform ABIs remain open. |
| G1 | Module resolution and ownership | Define module image/loading, resolution/layers, ownership and services using genuine named-module inputs. Metadata-only module-info and source module imports do not implement this runtime. Owns JVM-011. | 48 launches include explicit and automatic boot modules, service discovery with class-path and child loaders, and reload. A complete system image and additional layers remain open. |
| G2 | Module access enforcement and integration | Readability and qualified exports/opens; positive/negative reflection and Lookup access, service/layer and loader identities. Depends on G1 and B/C access foundations. | Caller-checked dynamic reads, exports, opens and service uses extend the static access checks. Full encapsulation, loader and layer combinations remain open. |
| Exit | Whole approved workload reconciliation | Run the applicable retained release/compiler/runtime/browser gates on the final implementation and reconcile package/source obligations. No full Java SE claim while required contracts remain partial, missing, unassessed or host-blocked. | The retained release, compiler and library checks run on each push. Compare their recorded commit with the intended revision. Passing those workloads leaves unassessed contracts and host limitations open. |

Implementation proceeds in the order above. Read-only planning and independent
test preparation may overlap, but shared runtime/source changes and producer
inputs stay frozen during acceptance runs. D/F dependencies must remain
visible rather than being silently skipped to advance the table.

## Current evidence

The [bootstrap declaration comparison](java-se-linkage.md) now checks each
exported API view on both Java 21 and Java 25. Its [reviewed baseline](../ci/java_se_linkage.lock.json)
tracks the remaining gaps by release. The library workflow retains the
underlying identities and each independent host comparison.

The expanded [extension tests](../ci/java_library_extensions_test.mjs)
now cover five drivers, 30 execution cells and 102 outcome lines. The
core library adds 27 cells and 129 outcomes. Module checks now include
child layer creation and 54 executions. See the [module profile](service-loader-profile.md)
and [file host limitations](file-coherence.md) for the host boundaries.

The [additional library checks](java-se-linkage.md#additional-library-probes)
exercise bootstrap methods, numeric conversions, headless desktop and print
APIs, parameter data, XML catalogs, TIFF metadata, list formatting and locale
identifiers. These are bounded comparisons. Missing provider integrations,
image codecs, serialization behavior and untested language and VM contracts
remain open.

The subsequent checks also cover explicit input-filter policies, logging
providers, regular expressions, provider dispatch, nominal constants,
chronology, component policies and typed layout handles. The
[stream tests](input-filter-policies.md) exercise policy enforcement during
ObjectInputStream reads. Custom readers and class evolution need further
coverage. The declaration ledger and individual host reports measure
different properties.

## Earlier evidence

The follow-up to `2e2b4b529` extends the original profiles. D3 and E1
share a [separate runner](../ci/java_library_extensions_test.mjs) with
12 execution cells and 48 outcomes. The D4 soft-reference experiment
records deterministic controls separately from observed collection.
The library workflow keeps the parallel gatherer, HTTP/2, TCP and
foreign-memory results in distinct files. The 48 module launches
include the earlier scenarios. Do not add the older module count again.
For an integrated verdict, use the individual [workflow runs](https://github.com/seo-rii/doppio/actions)
for the exact revision being evaluated.

- On `19e111ff7`, the C7 checks covered 414 cases and 1,242 outcomes.
  The sealing comparison checked 195 public sealed types and 241 public
  edges. The D1–D4 and E1–E2 checks covered 203 cells and 275 outcomes.
  An instruction-frame group exceeded the Node time limit under load.
  It passed separately on the same build with the original time limit.
- On `9298dc16d`, the release CLI and browser builds, retained Java 17
  tests, library and host workflow, package consumer and Pages browser
  smoke passed. The change preserves the declared access flags of
  host-backed methods and constructors when queried through reflection.
  These results do not cover changes after those commits.
- [C7e verification and sealing](phase-c-invocation.md#c7e-public-verification-parser-and-sealing)
  records the native source, loader and public edge checks.
- [D1–D4](phase-d-execution.md) records the shared execution model and
  separates the cleanup experiment from deterministic acceptance results.
- [E1–E3](phase-e-libraries.md) records the collection and stream tests,
  the original data differences and the two release-specific profiles.
- [F and G host profiles](host-feasibility.md#implemented-host-profiles)
  describes the launch flags, grants, commands and unresolved limitations.
  The [library workflow](../.github/workflows/java-library-probes.yml)
  retains the raw comparison results alongside the existing release jobs.

Each receipt names its own implementation. Selected tests may progress
while complete package contracts remain open. Outstanding D/F dependencies
continue to block the whole-workload exit.

The [package review](phase-a-inventory.md#reconciling-the-planning-packages)
accounts for 171,514 applicable source obligations on Java 21 and 178,277
on Java 25. It distinguishes shared owners, excluded rows and packages
with no assigned rows. No full contract has been inferred from a passing
probe.

## Starting evidence

The selected C7d1–C7d5 worklist is closed at implementation
`a3f946decf70ad46f840417c8457fafce0e42bdc`, documented and pushed by
`78b559c6b4cafabecedb45397eb3d0ab70168df9`. Its independent consumer checked
all466 C7 units,3 VM tests and eight native25/Node/Chromium gates:
200 cases/75 cells/600 outcomes,220 nominal public types. See the
[C7d5 receipt and boundaries](phase-c-invocation.md#c7d5-verified-structural-legacy-and-final-selected-exit-2026-10-13).
The195-type sealed axis, remaining general verifier/parser families and named
modules were explicitly unproved; this new plan does not retroactively change
those old flags or receipts. C1–C6/B, retained323 and compiler consumers were
not rerun by that final C7d5 exit.
