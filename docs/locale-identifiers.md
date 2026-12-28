# Locale identifiers and country codes

Doppio uses the installed Java runtime's locale cache and data providers.
The three `Locale.of` overloads call the existing cache with empty strings
for omitted arguments. `Locale.availableLocales()` returns a fresh stream of
the locales offered by these providers. Provider data varies by runtime.
The installed SDK in this comparison reported 160 locales, while the
pinned JDK 21 and JDK 25 reported 1,069 and 1,158 respectively.

The bootstrap overlay adds `Locale.IsoCountryCode` as a public member type
in both the runtime and compiler views. Its immutable sets contain 249
two-letter codes, 249 three-letter codes and 31 withdrawn four-letter
identifiers. The country table removes the old AN/ANT entry, now represented
by ANHH. The existing locale cache keeps its original keys. Queries return
the modern he, yi and id spellings by default.

The case-folding helper validates tags using the retained locale builder,
preserves variant spelling and extension order, and applies the
release-specific malformed-tag error index. It does not update the full
language subtag registry or the installed localization data.

## Verification

Build the CLI and browser and prepare the pinned JDKs, then run
`node ci/java_locale_test.mjs`. The test compares the three compiler overlay
entries to the runtime transformer, checks retained method bodies and
runs [LocaleIdentifiers](../classes/modern_fixture/LocaleIdentifiers.java)
on each pinned JDK, Node and Chromium. The resulting
`build/java-locale-results.json` records six executions and 48 outcomes,
including the full sorted country code sets, language aliases, tag
folding, malformed input and the order of each runtime's available
locales.
