# Object input filter policies

The Java 21 and Java 25 comparison covers the policy API in
`java.io.ObjectInputFilter`. A caller supplies a `FilterInfo` snapshot, and a
policy returns `ALLOWED`, `REJECTED` or `UNDECIDED`. The probe checks class
names, prefix rules, package and subpackage matching, module qualifiers,
resource limits, invalid inputs, predicate composition, short-circuit
behavior and one-time configuration. Each test process has its own
configuration, including the reference JVMs.

The stream comparison exercises real `ObjectOutputStream` data, including
a cyclic graph, a superclass, shared references and a primitive array.
The bootstrap transformation keeps the SDK's parser and routes its class,
proxy interface, array-length, back-reference and replacement checks to a
per-stream policy. Byte counting takes place below the peek and block buffers.
The trace records the class, array length, depth, reference count and byte
count at every callback, including the second top-level read. A second JVM
process tests the one-time process factory and its two invocations for a
new stream with a user-supplied filter.

The superclass tests include a class that the resolver cannot find. A
resolved child can still have a serializable local parent without a
matching resolved descriptor. The filter sees that parent before custom
deserialization and skips ancestors already checked.

The suite checks that a rejected class or superclass prevents the fixture's
custom `readObject` from running. It tests null results, thrown exceptions,
process defaults and replacements from both `readResolve` and `resolveObject`.
The comparison does not cover all allocation paths inside custom readers,
incompatible class hierarchies, security manager checks, startup properties
or arbitrary malformed input. Passing it cannot establish the safety of
deserializing untrusted data.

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

Run `node ci/java_stream_filters_test.mjs` against the same build to verify
the compiler projection, type-check the transformed bytecode and replay
the streams. This produces `build/java-stream-filters-results.json`.

## Collection storage

An object stream can encode a collection as a count and a sequence of
elements. The SDK reconstructs its storage without a serialized array
descriptor. The bootstrap reader now reports the logical storage size to
the same stream filter before allocation. Checks use the stream's actual
depth, reference count and byte position. They avoid calling an overridable
collection method while the instance is incomplete.

Run `node ci/java_collection_filters_test.mjs` to replay the collection
traces. The results in `build/java-collection-filters-results.json` cover
ArrayList, ArrayDeque, PriorityQueue, CopyOnWriteArrayList, HashMap,
LinkedHashMap, HashSet, LinkedHashSet, Hashtable, Properties and
IdentityHashMap. The fixtures include empty, populated and shared objects,
capacity changes, resource limits and callback failures. Storage layouts
and capacities inside the retained SDK may differ from the reference JVM.
These checks do not bound every allocation in a custom deserializer.
