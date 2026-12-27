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
| D2 | Thread lifecycle and virtual threads | Builders/start, join/interrupt, sleep/park, thread-local state, monitor and executor interactions. Genuine virtual-thread lifecycle must not be replaced by an `isVirtual` flag. Depends on D1; blocking-I/O integration requires F. | Selected exit passed, 30 cells. Blocking I/O, pinning and complete thread metadata remain open. |
| D3 | Concurrent libraries and ScopedValue | Executors/futures/publisher demand and cancellation; nested binding/carrier composition, success/failure restoration and per-thread isolation. Owns LIB-003, without recounting D1/D2 mechanics. | Selected exit passed, 21 cells and 33 outcomes. General executor and subscriber races remain open. |
| D4 | Reachability and cleaner lifecycle | Reference processing, cleanup ownership, cancellation and resource lifetime. Owns LIB-004; resolve host reachability and F's I/O dependencies before claiming completion. | 36 explicit lifecycle cells passed. Automatic cleanup observed separately. Weak and phantom processing and direct-buffer cleanup use guest daemons. Soft references and general reachability remain open. |
| E1 | Sequenced collections | Related List/Set/Map and reversed/view/update contracts with values, identities and exceptions. Owns LIB-001. | 48 cells passed on the selected live views. Broader iterator, serialization and wrapper behavior remains open. |
| E2 | Streams and collectors | Sequential pipelines, short-circuiting, stateful operations, resource closure and collector contracts. Parallel execution requires D's model and its own evidence. Owns LIB-002. | 48 cells passed, including two Java 25 gatherer groups. Parallel gatherer combination and general cancellation remain open. |
| E3 | Core and data libraries | Group math, time, formatting, random, charset/Unicode/locale and security families by actual shared contracts. Specify data-version and serialized/seeded-vector policies; arbitrary random-byte equality is not evidence. Owns LIB-008. | 48 of 48 matched with VM-wide Java 21 and 25 profiles. Broader locale, serialization and provider coverage remains open. |
| F1 | Host capability and file/channel contracts | Separate Node/Chromium capability inventory; providers, attributes, links, walking/globs, secure operations, channels and resource lifetime. Owns LIB-005; resolve any D blocking-I/O dependency. | 30 of 30 matched after adding InMemory link support. Secure operations, mapping and general lifetime integration remain open. |
| F2 | Networking and transport | Protocol/transport, asynchronous lifetime and specified errors, with per-host feasibility and D's scheduling/cancellation model. Owns LIB-006. | Twelve HTTP comparisons include demand-driven response delivery. Eight grant and four cancellation controls passed. Request streaming, raw sockets and TLS metadata remain open. |
| F3 | Processes and management | Process, management and diagnostics contracts with explicit platform capabilities and lifecycle/error evidence. Owns LIB-009. | 24 process and platform thread checks passed. VM halt now closes pending pipes and stops direct children. Child launch requires an opt-in Linux Node grant. Chromium cannot launch children. |
| F4 | Foreign-interface feasibility and implementation | Decide supported Node/browser arenas/segments, lifetime/confinement, layouts and controlled downcall/upcall ABI. Existing JS native bindings are not general JNI/foreign-linkage evidence. Owns LIB-010. | Three Java 25 comparisons passed for scoped memory and a fixed WebAssembly int(int) ABI. General native linkage remains open. |
| G1 | Module resolution and ownership | Define module image/loading, resolution/layers, ownership and services using genuine named-module inputs. Metadata-only module-info and source module imports do not implement this runtime. Owns JVM-011. | Explicit boot-layer modules, services and modular JARs passed on both guest hosts. A complete system image and additional layers remain open. |
| G2 | Module access enforcement and integration | Readability and qualified exports/opens; positive/negative reflection and Lookup access, service/layer and loader identities. Depends on G1 and B/C access foundations. | Qualified access, public lookup, receiver validation and denial controls passed in the selected boot layer. Dynamic graph changes and wider loader coverage remain open. |
| Exit | Whole approved workload reconciliation | Run the applicable retained release/compiler/runtime/browser gates on the final implementation and reconcile package/source obligations. No full Java SE claim while required contracts remain partial, missing, unassessed or host-blocked. | Scoped comparisons reached G2. The complete retained runtime, compiler and package obligations remain open. |

Implementation proceeds in the order above. Read-only planning and independent
test preparation may overlap, but shared runtime/source changes and producer
inputs stay frozen during acceptance runs. D/F dependencies must remain
visible rather than being silently skipped to advance the table.

## Current evidence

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
