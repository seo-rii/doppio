# Java SE declarations in the bootstrap image

The release CLI now checks every exported type and member view in the
[locked Java 21 and 25 API census](../ci/java_se_api_census.lock.json)
against the classes that Doppio supplies. The check covers 22 Java SE
modules. Its denominator excludes preview and non-SE exports. The larger
[phase A inventory](phase-a-inventory.md) also contains language, VM and
supplementary contracts.

## Reproduce the comparison

Build the release CLI and prepare the locked JDKs as in the
[library workflow](../.github/workflows/java-library-probes.yml). Then run

```sh
node --test ci/java_se_linkage_test.mjs
node --no-deprecation --max-old-space-size=4608 ci/java_se_linkage.mjs
```

The checker verifies the census digest and owner projection. A second
compiler pass resolves binary names, the erased descriptor on the original
declaration and the enclosing instance on non-static member constructors.
Each identity must match exactly once. For each release, the checker opens
the configured bootstrap archives in loader order, applies the corresponding
Unicode and Java release-specific class transformations, reads class metadata and walks parent
and interface declarations. The probe uses the CLI image directly. It
does not instantiate a test double for the library.

Each run writes module and release totals, the Git revision and the image
digest to `build/java-se-linkage/results.json`. The adjacent
`jdk21.jsonl.gz` and `jdk25.jsonl.gz` files retain all results. For example,
to inspect missing types in the Java 25 image, run

```sh
gzip -dc build/java-se-linkage/jdk25.jsonl.gz |
  jq -r 'select(.group == "types" and .state == "missing-type") | .binary'
```

Review changes per identity against a previous artifact before accepting
a new [baseline](../ci/java_se_linkage.lock.json). The digest covers each
unresolved ID, descriptor and reason. An improvement elsewhere cannot hide
a new gap even when totals stay equal. After review, rerun with
`--write-baseline` and commit the updated lock with the implementation.
The normal CI run only reads this lock.

## Reading the results

- `types` counts types once. `declared` and `inherited` partition member
  views by the declaring owner in the reference JDK. A missing class can
  therefore account for many unresolved member views.
- `shape-present` means the class kind or the erased member descriptor
  and selected access flags passed a declaration search. The check does
  not run bytecode, model every JVM resolution rule, verify generic
  signatures, compare exception lists or constant values, or prove host
  behavior. Call-site emulation without a declaration can also appear as a
  gap. Host-generated classes and VM intrinsics need separate checks.
- The shared image contains some APIs from later releases. The check asks
  which required declarations are available for each release. It does not
  reject every extra declaration. A green job can still have outstanding
  gaps. No product certification or complete Java SE verdict follows.

## Current declaration differences

In the [locked comparison](../ci/java_se_linkage.lock.json), every
required type has the expected binary name, kind and checked flags. The
remaining differences are member views. An inherited view counts once per
exposing type and may repeat the same underlying declaration.

| Reference | Type matches | Views checked | Declared gaps | Inherited gaps | Total gaps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Java 21 | 4,017 | 168,181 | 324 | 116 | 440 |
| Java 25 | 4,284 | 174,887 | 383 | 126 | 509 |

For example, the outstanding declarations include socket options,
scheduled fork/join operations in Java 25 and Swing text rendering. The
ledger also records visibility and modifier differences. Inspect the
specific entries before choosing a compatibility fix.

```sh
gzip -dc build/java-se-linkage/jdk25.jsonl.gz |
  jq -r 'select(.group == "declared" and .state != "shape-present") | [.owner, .id, .descriptor, .state] | @tsv'
```

## Behavioral coverage

The [extension probes](../ci/java_library_extensions_test.mjs) run the
same class files on the pinned native JVM, Node and Chromium. They check
array range errors, null and NaN ordering, unsigned comparisons, reference
identity, atomic witnesses, overlapping absolute buffer transfers, marks,
read-only views, alignment, future subclass dispatch and cancellation.
The retained atomic implementation uses stronger volatile and CAS operations
for weaker modes. The probes do not establish every permitted memory-model
execution. Buffer-to-buffer transfers snapshot source elements before
overlapping writes, which costs memory proportional to the transfer length.

Use `-Ddoppio.java.release=21` for the older heap-buffer alignment and
class-file version profile. The default is 25. Unicode data selection
uses the separate `-Ddoppio.unicode.release=21` property. Neither option
selects a different host JDK at runtime.

Additional checks exercise Unicode block and script tables, character
names, text and arithmetic, [file coherence](file-coherence.md), stream
and path operations, and [module services](service-loader-profile.md).
The workflow retains independent reports so a browser limitation or
a failed probe remains visible.

## Additional library probes

The [library workflow](../.github/workflows/java-library-probes.yml)
preserves the results for each group separately. Each fixture in the
table runs on the pinned reference JDK and the Node and Chromium builds.
Java 25-only declarations use Java 25 inputs.

| Area | What the comparison exercises | Scope limits |
| --- | --- | --- |
| [Bootstrap APIs](../ci/java_bootstrap_values_test.mjs) | Direct concatenation, record and constant bootstrap calls, exact conversions, checksum vectors and service values | Direct method calls do not exercise all dynamic call sites, lookup privileges or service discovery paths. |
| [Numeric wrappers](../ci/java_numeric_wrappers_test.mjs) | All 65,536 binary16 encodings with canonical NaNs, selected rounding boundaries, bit masks, subsequence parsing and reflected constants | NaN payload preservation and arbitrary mutations of the input sequence are outside the probe. |
| [Desktop](headless-desktop.md) | Headless desktop events, resolution variants, Swing and print values | No native desktop, printer or audio device is exercised. |
| [Parameter data](../ci/java_parameter_data_test.mjs) | Defensive copying, destruction, request validation and interface metadata | No claim of provider availability, wire format compatibility or cryptographic operations follows. |
| [XML](java-xml.md) | Local catalogs, typed XPath results, DOM traversal and factory selection | Catalog resource access is local. External providers require independent validation. |
| [TIFF](tiff-metadata.md) | Tag dictionaries, typed fields, directories and selected metadata conversions | Encoding and decoding image pixels are separate work. |
| [List formatting](list-format.md) | JDK 25 list patterns, formatting, parsing and selected serialization round trips | Generated locale data coverage exceeds the sample of live VM executions. |
| [Locale](../ci/java_locale_test.mjs) | Factories, language identifiers and ISO country codes | The retained locale providers expose a smaller set of locales than the reference JDKs. |
| [Input filters](input-filter-policies.md) | Filter policies, stream callbacks, resource counts, rejection, replacements and factory configuration | Custom reader allocations, class evolution and startup overrides need further tests. |
| [System logging](system-logger.md) | Caller module identity, localized JUL records and class-path provider discovery | Module-path-only providers and initialization failures require separate checks. |
| [Regular expressions](regex-profile.md) | Named groups, result snapshots, replacements and streams | A callback that restores the original state can evade modification detection. |
| [Provider dispatch](../ci/java_provider_dispatch_test.mjs) | KEM and KDF service dispatch to an explicit test provider, value ownership, failures and unsupported sound files | No algorithms or cryptographic providers are installed. The fixture provider rejects operations. Mixer availability, sampled playback and MIDI support remain unverified. |
| [Layout handles](../ci/java_layout_access_test.mjs) | Struct fields, sequence and table coordinates, typed access, exchange, bounds, read-only views and arena closure | Operations use the guest arena monitor. This probe cannot establish native memory ordering, cross-agent atomicity or unrestricted native access. |
| [Nominal descriptions](value-descriptors.md) | Enumeration, string and wrapper descriptors, resolution and nominal interface identity | Hidden types and all lookup privileges require separate testing. |
| [Date values](date-operations.md) | Date sequences, epoch conversions, chronology defaults and truncation | The retained time zone and calendar data can differ from modern JDKs. |
| [Components](../ci/component_policies.mjs) | Peerless focus requests, mixing regions and Swing action selection | Curves use line segments. A native focus handoff and on-screen composition are unverified. |
| [Reflection and thread identity](../ci/java_mirror_entries_test.mjs) | Nest queries, thread identity, fences and Java 25 primitive lookup | These calls do not establish Java Memory Model ordering across hosts. |
| [Swing coordinates](../ci/swing_coordinates.mjs) | Fractional text coordinates, bias, legacy and multi-UI dispatch and tooltips | The probes use headless delegates. Live window system integration is unverified. |
| [Console](console-profile.md) | Locale overloads, character set, terminal detection and Linux pseudo-terminal password echo | Browser runs are non-interactive. Concurrent reads, signals and other encodings remain untested. |
| [Time units](../ci/java_time_unit_test.mjs) | Concrete enum shape, saturating conversions, timeout decomposition and timed operations | Scheduler precision and contention are host-dependent. |
| [Reflection flags](../ci/java_reflected_flags_test.mjs) | Version-specific class finality, member, array and parameter flags, generics and default methods | The two release profiles do not exercise every historical class-file format. |
| [Output charsets](output-charsets.md) | File and stream constructors, byte writes, encoder inheritance and write and close failures | Device files, concurrent writes and additional providers are untested. |
| [Class loaders](../ci/loader_ownership.mjs) | Named constructors, module identity, package ownership, lazy resources and parallel registration | Protocol handlers, JAR sealing, security manager behavior and a complete platform module image require further work. |
| [Random generators](../ci/java_random_adoption_test.mjs) | Factory identity, bounded generation, adapter dispatch, splitting and streams | Exact distribution sequences across JDK releases, parallel encounter order and wrapper serialization are unverified. |
