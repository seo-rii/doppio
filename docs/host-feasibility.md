# F and G feasibility review

The local `capabilities.json` probe at `b9f9bec67c4d8422fbe1d0468c7f3b777de85d43`
recorded exposed bindings on Node 24.21.0 and Chromium 143.0.7499.4.
It exercised no file access, network connection, process launch or foreign
call. The following work remains open.

## F1 Files and channels

[Files](../classes/modern_classlib/java/nio/file/Files.java) delegates
selected traversal and channel operations to the provider. The
[dispatcher](../src/natives/sun_nio.ts) tracks BrowserFS identities, but
`openat0` and `unlinkat0` still throw. [Mapped buffers](../src/natives/java_nio.ts)
use copied storage. Node exposes file opening. Chromium exposes BrowserFS,
an origin-private directory API and a file picker, each with different
access and persistence rules.

Keep Node temporary directories and browser virtual mounts as separate
fixtures. Compare traversal, attributes, links, globs, partial transfers,
cancellation and close against each provider. Check that an old mapping
cannot write through a reused descriptor. Track secure directory-relative
operations, atomic no-follow, cross-process locking and shared mappings
separately. See the [filesystem limits](support.md#explicit-boundaries).

The [provider input](../ci/library_probes/FileProviderSmoke.java) creates
a private tree per cell and removes only its own paths. At
`bdb13f216e51fe0589a69af644b30202784fc5ba`, all ten native and ten
Node cells matched. Six Chromium cells matched, covering both directions
of a channel transfer, positions and closed access, directory traversal,
glob matching and basic attributes. The two link groups on both releases
failed with `IOException` and `ENOTSUP` in Chromium. Preserve these four
failures. To repeat the diagnostic run `node ci/library_probes.mjs F1`.

## F2 Transport

Node exposes socket and UDP bindings. The Chromium page exposes WebSocket
and WebTransport but no TCP or UDP socket constructors. The
[legacy socket bridge](../src/natives/java_net.ts) rejects bind, listen and
accept. [HttpClient](../classes/modern_classlib/java/net/http/HttpClient.java)
rejects sends and WebSocket connection attempts. Test controlled loopback
servers, streaming demand, redirects, TLS failures, timeouts, cancellation
and late completion. Keep browser origin policy visible in the results.

## F3 Processes and management

Node exposes spawn, while this page has no Node process binding.
[ProcessHandle](../classes/modern_classlib/java/lang/ProcessHandle.java)
covers selected current and parent metadata. The
[UNIXProcess bridge](../src/natives/java_lang.ts) rejects launch and lacks
wait and destroy. Separate actual child exit, stream closure and cancellation
from [management counters](../src/natives/sun_management.ts), some of which
are synthetic or unavailable.

## F4 Foreign interfaces

Both hosts expose WebAssembly. Neither exposed a global FFI binding, and
the [native library bridge](../src/natives/java_lang.ts) rejects dynamic
loading and symbol lookup. Start with bounded segments, layouts, alignment,
byte order, thread confinement and invalidation after arena close. Test a
fixed WebAssembly import and export as a separate ABI experiment. General
native linkage, callbacks and address lifetime still need a host-specific
implementation and independent evidence.

## G1 Resolution and G2 access

[Class metadata](../src/ClassData.ts) recognizes module descriptors.
[Loader caching](../src/util.ts) supplies unnamed modules, while
[Module](../classes/modern_classlib/java/lang/Module.java) returns null
descriptors and layers and grants every read, export and open query.
First resolve genuine named-module inputs into layers, package owners,
loader identities and service providers. Then extend
[access checks](../src/ClassAccess.ts) with readability and qualified
exports. Exercise deep reflection and Lookup separately with allowed and
denied callers, including same-name classes in distinct loaders.

## Named-module experiment

The [three-module input](../ci/library_probes/src/probe.app/probe/app/Main.java)
ran against both locked native JDKs. Each resolved all three boot-layer
modules and exactly one service provider. A qualified export allowed a
direct call and an opened package allowed private access for the intended
caller. Reflection and Lookup rejected the observer. Both compilers
rejected the negative source for the unexported package.

At `bdb13f216e51fe0589a69af644b30202784fc5ba`, the Node CLI rejected
`--module-path` for both releases. A separate classpath control on the same
files failed the named-module ownership assertion. No guest service,
qualified access or Chromium result follows from those failures.

Run `bash ci/library_probes/probe.sh "$PWD" "$(mktemp -d)"` from the
prepared repository. The script records each command, exit code, output
and the before and after hashes in the supplied empty directory. Its own
exit status reports collection of the evidence. Inspect the individual
exit files for the compiler, native, module and classpath verdicts.
