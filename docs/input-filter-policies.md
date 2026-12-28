# Object input filter policies

The Java 21 and Java 25 comparison covers the policy API in
`java.io.ObjectInputFilter`. A caller supplies a `FilterInfo` snapshot, and a
policy returns `ALLOWED`, `REJECTED` or `UNDECIDED`. The probe checks class
names, prefix rules, package and subpackage matching, module qualifiers,
resource limits, invalid inputs, predicate composition, short-circuit
behavior and one-time configuration. Each test process has its own
configuration, including the reference JVMs.

**Stream integration is still open.** The retained SDK's
`ObjectInputStream` has no input-filter callback or per-stream filter state.
Changing `Config` or creating a policy does not cause that stream to consult
the policy. The replay fixture invokes `checkInput` explicitly. It cannot
demonstrate filtering during deserialization. Process startup overrides and
custom factory loading are also outside this comparison.

On class-path launches the retained bootstrap archive can report unnamed
modules. For a bootstrap-defined class without a named module, the policy
uses the exported package ownership table from the pinned JDK 25. Named
modules keep their reported identity. Other unnamed loaders have no such
fallback. This covers public Java SE packages, with no inference for JDK
internals or arbitrary loaders.

After preparing the pinned toolchains and building the CLI and browser
runtimes, run `node ci/java_input_filters_test.mjs`. The test checks the
stored package projection by running `ci/InputFilterPackages.java` with the
pinned JDK 25. Native, Node and Chromium results and the runtime hashes are
recorded in `build/java-input-filters-results.json`.
