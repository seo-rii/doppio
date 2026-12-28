# java.util compatibility checks

Build the release CLI, browser and compiler projection, then prepare the pinned
JDKs before running these checks. Each fixture runs unchanged on its reference
JDK, Node and Chromium.

## Collections, scanning and locks

`node ci/java_util_basics_test.mjs` compares Java 21 and 25 collection factories,
generator-based shuffling, summary statistics initialization, exception causes,
identity strings, XML properties, module-aware bundles, locale providers, lock
stamps, blockers and delayed queues. The Java 25 inventory probes compare
currency and zone streams with the available data on each host. Currency,
timezone and locale versions can differ across SDKs.

The scanner cases cover file, path, stream and channel charset constructors,
resource closure, token consumption, regular expression groups, empty matches
and a conflicting iterator. Modification detection checks match boundaries
between elements. A change that leaves the same match boundaries may be missed.
Named module bundle lookup constrains resources and classes to the supplied
module. It does not yet provide complete service-provider lookup or module
cache sharing.

The concurrent map view retains the final methods that the JDK itself inherits
from its internal collection view. The public `Set` declarations of the same
methods do not carry the final modifier. Only `removeAll` lost finality in the
underlying collection view.

## ZIP codecs

`node ci/java_util_zip_test.mjs` verifies direct and heap buffer transfers,
dictionary negotiation, mixed array and buffer APIs, reset, malformed input,
read-only destinations and local ZIP timestamps. Java 25 also exercises
automatic closure. The adapters stage bytes for the retained pako streams,
so large direct buffers require extra heap space and input must remain
unchanged until consumption. Compression ratios and exact compressed bytes
can vary between implementations.

## Multi-release archives

`node ci/java_util_jar_test.mjs` creates archives with and without an active
Multi-Release attribute, including version-only resources, future versions
and metadata that must stay hidden. Both editions compare base and explicit
views, logical and physical entry names, byte access and stream contents.
Explicit version lookups scan the archive directory. The separate classpath
loader retains its own runtime version policy.
