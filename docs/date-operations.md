# Date and chronology comparisons

The bootstrap overlay exposes date and time operations on the retained
classes. LocalDate keeps both erased and covariant era descriptors. EPOCH
is initialized alongside the SDK's MIN and MAX fields. Date streams use
the original date as the anchor for each step. For steps involving months,
the implementation bounds the count by the end month, then searches the
remaining range in epoch days. A short month cannot permanently shift the
following dates. The stream still computes each element lazily.

Run `node ci/java_time_values_test.mjs` after building the release CLI and
browser runtimes with the pinned JDKs. The comparison checks compiler and
runtime class bytes, date arithmetic near month and year boundaries,
offsets, negative instants and durations, and chronology defaults. It runs
the same fixtures on the reference JVM, Node and Chromium and writes
`build/java-time-values-results.json`. The one-argument Instant interval
probe uses Java 25 only.

The SDK reads the Japanese calendar rules through a bootstrap helper that
adds Reiwa only to the retained sequence ending with Heisei. The overlay
uses the resulting canonical era object for the public REIWA constant.
The fixture checks the 2019 boundary, lookup identity and epoch conversion.

Time zone data, locale data and non-ISO calendar calculations still depend
on the retained SDK. The offset cases use fixed offsets. They do not
establish parity for every historical zone transition, calendar rule
or localized formatting convention.
