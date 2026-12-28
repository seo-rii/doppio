# Java 25 list formatting

The Java 25 shim implements `java.text.ListFormat` with the pattern inventory
of the repository's locked Corretto 25 image. Its data are independent of the
host operating system's locale database. The no-argument factory uses the
guest's default formatting locale. The class ships alongside the other modern
shims and is also visible on older Doppio release profiles.

From the repository root with the locked JDKs prepared, run
`node ci/list_patterns.mjs`. It re-extracts all five patterns per locale,
type and style from the public JDK API. It verifies the checked-in table,
then compares formatting and parsing with the original JDK and with only
the new formatting classes patched into that same JDK. This covers all
1,158 locales, all nine type/style pairs and lengths one through six.
The comparison includes parse positions, three serialized examples and
their behavior after deserialization. To update the data after reviewing
a change of JDK, use `node ci/list_patterns.mjs --write` and rerun the check.

After building the release CLI and browser, run
`node ci/java_list_format_test.mjs`. This separate check uses one class tree
compiled by JDK 25 and runs it on the unmodified JVM, Node and Chromium.
It checks custom patterns, offsets, ambiguity, invalid arguments, attributed
fields, defensive copies and a 15-locale sample including fallback and Unicode
extensions. The output is `build/java-list-format-results.json`.

The full locale comparison exercises the shim on the JDK. Only the separate
sample measures the guest runtime. Arbitrary custom patterns, locale-provider
overrides, every fallback locale, Java 8 guest `MessageFormat` differences and
cross-runtime deserialization remain outside this evidence.
