# E1–E3 collections, streams and data

## E1 sequenced views

At `b9f9bec67c4d8422fbe1d0468c7f3b777de85d43` the eight original
[collection groups](../classes/modern_fixture/SequencedRegression.java)
passed on both native JDKs. Only the deque and sorted groups matched on
both guest hosts. The other six exposed missing reverse-list marker and
bridge behavior, missing linked set and map connectivity, missing live
views and absent unmodifiable factories.

The [bootstrap transformer](../src/ClassLoader.ts) supplies the LinkedList
bridges, the linked set and map interfaces and the Collections factories.
The reverse list delegates iteration to a forward list iterator. The
[linked hash operations](../classes/modern_classlib/java/util/DoppioLinkedHash.java)
move nodes without replacing equal keys. The VM supplies access to the
retained HashSet backing map. The Java helpers compile against the actual
retained SDK nodes. Reverse iterators follow the same links and check the
same modification count. A polled entry is an immutable snapshot even
when its key or value is null. An entry obtained by iteration can still
write through until protected by an unmodifiable view.

At `d74cb89d9bcba5caa858d955bf436d7183fe5166` all eight groups passed on
each of Java 21 and 25 across native, Node and Chromium. The successful
run followed an aborted attempt that detected the compiler JAR changing
during a simultaneous smoke build. Keep the two runs separate. Two smoke
builds produced the same 50-entry compiler artifact. The source checks
cover 168 generated bodies and 1,653 retained bodies.

These tests establish the chosen endpoint, identity, exception, iterator
and write-through behaviors. The full bridge metadata, fail-fast behavior
under all mutations, access-order subclasses, view serialization and
arbitrary sorted subranges remain open.

### Sets backed by sequenced maps

`Collections.newSequencedSetFromMap` now delegates to a
[map-backed set](../classes/modern_classlib/java/util/DoppioSequencedCollections.java).
The public factory requires an empty map. A reversed set wraps the
reversed map directly, including existing mappings. Ordinary insertion
uses the backing map's encounter order. Positional insertion uses
`putFirst` and `putLast` so a linked map can reposition its original
key object and a sorted map can reject the operation.

[SequencedMapSet](../classes/modern_fixture/SequencedMapSet.java) checks
the generic factory signature, invalid inputs, empty endpoints, null
keys, changes through both views, ordered traversal, iterator removal
and detection of a conflicting reorder. It checks positional failures
on a tree map and writes rejected by an unmodifiable map. A linked set
round trip restores an independent ordered set. Serializing its reversed
view fails because the reversed backing map is not serializable.
Cross-runtime object streams and arbitrary backing maps remain untested.

Run `node ci/java_library_extensions_test.mjs` for the shared
[D3 and E1 checks](phase-d-execution.md#immediate-future-observations).
The E1 driver matched all four outputs on Java 21 and 25
across native, Node and Chromium, adding six cells and 24 outcomes to
`build/java-library-extensions-results.json`. These checks are separate
from the eight original groups.

## E2 streams and collectors

[StreamContracts](../classes/modern_fixture/StreamContracts.java) runs
seven groups at both release levels. The tests cover stable distinct
representatives, null-preserving expansion, demand, reuse rejection,
nested close and suppressed exception identity, downstream accumulation
and combination, splitting metadata and two parallel terminal results.
The parallel checks assert encounter order and values. They cannot
identify the number of workers used.

Object and primitive concatenation use the retained SDK splitters.
Prefix operations traverse on demand and keep only applicable ordering
and distinctness properties. Their wrappers do not split.
`Collectors.teeing` keeps the intersection of both downstream characteristic
sets, then removes `IDENTITY_FINISH`. The returned set is unmodifiable.

[GathererContracts](../classes/modern_fixture/GathererContracts.java)
adds two Java 25 groups. Windowing, the empty fold, composition, state
isolation, early stop, final output, exception propagation and close
are observable. The [sink](../classes/modern_classlib/java/util/stream/DoppioGathering.java)
forwards pushes directly to downstream operations on the consuming
thread. It stops traversal on rejection or integrator stop. Sequential
gatherers and unknown-size inputs keep one state. For a parallel stream
with a non-default combiner and a splittable `SIZED | SUBSIZED` input,
the consuming thread traverses the prefix while a guest virtual thread
integrates the suffix. The sink combines those states in encounter order,
drains the suffix output and finishes once. On early stop, close or failure
it cancels any outstanding task. Suffix output is buffered. This uses
the cooperative scheduler and does not establish multi-core execution
or a bound on the number of emitted values.

Run `node ci/gather_parallel.mjs` alongside the retained E2 suite. This
separate [Java 25 input](../ci/library_probes/GatherParallelProbe.java)
requires actual combiner calls, independent state, a single finisher,
ordered results, sequential fallback, composition, limits, exception
propagation and closure on the native JDK, Node and Chromium. It does
not fix the number of partitions or a worker interleaving. General
mapper cancellation and arbitrary backpressure remain open.

At `bdb13f216e51fe0589a69af644b30202784fc5ba` the seven common groups
and two Java 25 groups passed in 48 execution cells. Each original driver
was compiled by the corresponding locked javac. Node and Chromium used
the same class files as the native reference for each release.
The second run used the same revision and runtime and is counted once.
A separate Java 25 observation checked that four mapper calls ran on
virtual threads, at most two were active at once, output remained ordered,
and limiting a duplicating gatherer to three elements visited two inputs.
All three hosts agreed. This observation contributes no gate cells.

## Reproduction

Prepare the locked compilers, release CLI, browser bundle and Chromium.
Finish the compiler artifact smoke before starting a host run. Keep the
checkout and generated inputs fixed until the last runner exits.

```sh
set -e
bash ci/modern_bootstrap_overlay_smoke.sh
yarn ci:sequenced-collections:test
yarn ci:sequenced-collections
yarn ci:streams:test
yarn ci:streams
```

The [E1 runner](../ci/java_sequenced_collections_test.mjs) and
[E2 runner](../ci/java_streams_test.mjs) write their original per-host
results to `build/java-sequenced-collections-results.json` and
`build/java-streams-results.json`. Each gate requires all 48 cells,
including the browser, and checks the compiler outputs and host inputs.

## E3 core data diagnostic

Run `node ci/library_probes.mjs E3` from a prepared checkout. This
diagnostic writes a fresh results file under `build/` and exits nonzero
on a mismatch. The initial comparison used the same
[input](../ci/library_probes/CoreData.java) and pinned class bytes. The
committed replay function checks the archived rows against their original
release-specific outputs. This is a diagnostic, outside the E1 and E2 gates.

At `bdb13f216e51fe0589a69af644b30202784fc5ba`, all 16 native cells and
28 of the 32 guest cells agreed with their expected output. Both guest
hosts matched the arithmetic, time, locale, UTF, seeded random, provider
construction and serialization groups on both releases. The test fixes
the time zone and locale where relevant, checks seeded values and bounds,
and serializes a graph containing an alias, null and supplementary text.
It checks only successful construction and return from `SecureRandom.nextBytes`.
It does not evaluate entropy or compare unpredictable bytes.

The four differing cells all used `Character.isDefined` and
`Character.getType`. The table shows whether a code point is assigned.

| Code point | Java 21 | Java 25 | Node and Chromium |
| --- | --- | --- | --- |
| U+1F680 | Yes | Yes | Yes |
| U+1F9D0 | Yes | Yes | No |
| U+1FAE8 | Yes | Yes | No |
| U+1FAE9 | No | Yes | No |
| U+1FAEA | No | No | No |

Keep the two native baselines separate. A single unversioned table cannot
reproduce both values of U+1FAE9. Select a data profile for the guest
runtime as a whole, then verify the category, case, identifier and
directionality operations that consume it. A caller's class-file major
version alone does not identify the active runtime. Broader locale data,
cross-version serialization and provider behavior remain open.

### Release-specific Character data

The [guest lookup](../src/UnicodeProperties.ts) uses a single VM-wide
profile. Java 25 is the default. Launch the Java 21 profile with
`-Ddoppio.unicode.release=21`. The browser runner selects the same profile
before starting the VM. Neither the calling class's file version nor a
later change to a Java system property selects another profile.

The [generator](../ci/unicode_tables.mjs) runs the same Java snapshot
program on each locked JDK. After preparing both toolchains, use
`node ci/unicode_tables.mjs --write` to regenerate the compressed tables.
Rebuild the release CLI, then run `node ci/unicode_tables.mjs` to compare
the built implementation with fresh native snapshots. It checks category
at every code point and checks directionality, simple case mappings,
numeric values, digits and 17 predicates at range boundaries.

All 48 E3 diagnostic cells matched after this change, including the four
previously failing cells. The two native baselines above remain distinct.
This test does not cover contextual string casing, normalization or all
locale data.
