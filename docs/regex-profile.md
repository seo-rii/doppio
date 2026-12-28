# Regular expression API profile

The compiler and release images add the Matcher API to the retained Java 8
engine. Pattern keeps its writable named group table for parsing. The public
Pattern and Matcher accessors publish a read-only copy. MatchResult supplies
the named lookup defaults for application implementations. Matcher snapshots
wrap the engine's original independent group and text copies.

The StringBuilder overloads share the engine's append position. Function
replacements use the live matcher as the callback argument. The result stream
starts at the next match when consumed and returns independent snapshots.

Run `node ci/java_regex_test.mjs` with the release CLI, browser build and
locked JDKs available. It records the JDK 21 and 25 outputs and the Node and
Chromium comparisons in `build/java-regex-results.json`. The overlay verifier
also checks the generated methods and verifies the preserved parser and
snapshot bodies under their internal names.

Mutation detection checks the match cursor, region, input, pattern, group
array identity and append position. A callback that changes the matcher and
then restores those values can elude this best-effort check. The tests cover
the retained engine's syntax and selected replacement failures. Differences
in regular expression syntax across releases, diagnostic strings, parallel
stream scheduling and all Unicode matching rules require separate checks.
