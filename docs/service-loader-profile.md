# Service discovery and module descriptors

The module diagnostics launch the same compiled classes on the pinned JDK 21
and 25 runtimes, the Node CLI and Chromium. Each release uses its own javac
and jar tools. The browser diagnostic records the runtime snapshot, toolchain
lock, source and input inventories, actual commands, results and browser errors
in `build/module-layer-*/results.json`.

## What the probes cover

| Input | Behavior checked |
| --- | --- |
| [Explicit modules](../ci/library_probes/src) | Boot layer identity, directed reads, qualified exports and opens, and a provider in an encapsulated package |
| [Exploded modules and modular JARs](../ci/library_probes/binding) | Transitive reads, provider binding, missing uses, instance reuse, reload, and refused symbolic and reflective access |
| [Live grants](../ci/library_probes/dynamic) | Caller checks, repeated changes, delegated opens, distinct unnamed loaders, and the distinction between static declarations and added service uses |
| [Automatic JARs](../ci/library_probes/automatic) | Filename and manifest names, version, entry point, implied reads, ordered service declarations, constructor discovery and provider type |
| [Mixed module and class path](../ci/library_probes/mixed/modules) | Context and explicit loaders, isolated loader, named providers before loose classes, duplicate suppression, retained handles after reload and deferred construction |
| [Child layers](../ci/library_probes/layers) | Directory and JAR discovery, descriptor-only resolution, service binding, loader identity, live grants, resource encapsulation and sibling-layer isolation |
| [Class path alone](../ci/library_probes/mixed/plain) | A constructor provider with an unrelated static factory, missing and wrong service types, missing public no-argument constructor, failing constructor and duplicate entries |

The mixed test checks static factory return types and initialization counters.
Inspecting a provider handle leaves its holder uninitialized. Each `get()`
creates a new instance for these providers. Ordinary iteration and `findFirst()`
reuse a separate instance cache until reload. A provider can itself implement
sharing. The tests also check the cause of construction and factory failures,
a null factory result, and invalidation of a partially traversed stream.

[Descriptor tests](../ci/library_probes/mixed/modules/mix.app/mix/app/Descriptors.java)
compare the module's descriptor against its original `module-info.class`.
They exercise a read-only buffer at a nonzero position, a stream with trailing
data, package suppliers, truncation, qualified declarations, access flags,
provider order, versions, builder validation and immutable snapshots.
Boot descriptors use the bytes saved during resolution. For a JAR without
a descriptor, the VM supplies the automatic module's discovered metadata.

The child-layer fixture starts with a named host and a separate plugin
directory. It resolves two exploded modules with and without binding the
provider in a modular JAR. The same configuration is instantiated with a
shared loader and with a separate loader for every module. Both call code
in a dependency and find their own provider. A custom URLClassLoader defines
a third copy of the API. The tests check closed readers, a missing root,
invalid parents and a second assignment to the same loader. Additional
in-memory references exercise cyclic dependencies, overlapping exports
and optional transitive dependencies without opening class files.

## Running the checks

After installing the pinned toolchains, Chromium and the Java runtime image,
build the release CLI and web artifacts and run the probes from the repository
root.

```sh
./node_modules/.bin/grunt modern-ci-release-cli --grunt-ignore-compile-errors
./node_modules/.bin/grunt make_build_dir:release vite-release listings:release --grunt-ignore-compile-errors
bash ci/modern_bootstrap_overlay_smoke.sh
node --test ci/modern_overlay_verification_test.cjs ci/hidden_class_metadata_test.cjs ci/nominal_constant_overlays_test.cjs
node --test ci/module_layer_test.cjs
node ci/module_layer_browser.mjs
```

## Boundaries

The retained platform image provides a synthetic `java.base`. System module
discovery exposes this single image module. The tests use file-backed
directories and ordinary JARs. They do not cover multi-release JAR selection,
signed archives, a complete JDK system image, security-manager contexts,
all multi-parent conflict cases or changes to native-access policy.
The native-access query checks the default for java.base and user modules.
Enabling access requires an authorized caller. The JDK 25 warning policy and
command-line grants are outside this profile.
The descriptor reader checks structural and declaration errors exercised by
the probes. Exhaustive malformed class files, all historical class-file
versions and all version-string edge cases remain unverified.
