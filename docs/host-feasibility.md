# F and G feasibility review

The local `capabilities.json` probe at `b9f9bec67c4d8422fbe1d0468c7f3b777de85d43`
recorded exposed bindings on Node 24.21.0 and Chromium 143.0.7499.4.
It exercised no file access, network connection, process launch or foreign
call. The historical observations below precede the
[implemented host profiles](#implemented-host-profiles).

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

[HttpClient](../classes/modern_classlib/java/net/http/HttpClient.java)
uses Fetch on Node and Chromium. Linux Node can also open an outbound
[Socket](../src/SocketHost.ts) to one explicitly granted IPv4 loopback port.
HTTP and TCP have independent startup grants. Neither is enabled by default.
The [socket bridge](../src/natives/java_net.ts) does not expose bind, listen
or accept. Chromium has no raw TCP or UDP interface. Java WebSocket
connections and UDP remain unsupported.

## F3 Processes and management

Node exposes spawn, while this page has no Node process binding.
[ProcessHandle](../classes/modern_classlib/java/lang/ProcessHandle.java)
covers selected current and parent metadata. The
[UNIXProcess bridge](../src/natives/java_lang.ts) originally rejected
launch and lacked wait and destroy. Separate actual child exit, stream closure and cancellation
from [management counters](../src/natives/sun_management.ts), some of which
are synthetic or unavailable.

## F4 Foreign interfaces

Both hosts expose WebAssembly. Neither exposed a global FFI binding, and
the [native library bridge](../src/natives/java_lang.ts) rejects dynamic
loading and symbol lookup. The fixed WebAssembly experiment below tests
an import and an export on the two hosts. General
native linkage, callbacks and address lifetime still need a host-specific
implementation and independent evidence.

## G1 Resolution and G2 access

[Class metadata](../src/ClassData.ts) recognizes module descriptors.
[Loader caching](../src/util.ts) supplies unnamed modules, while
[Module](../classes/modern_classlib/java/lang/Module.java) now distinguishes
the explicit application modules described below. The
[access checks](../src/ClassAccess.ts) use readability and qualified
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

## Implemented host profiles

The [library and host workflow](../.github/workflows/java-library-probes.yml)
prepares the release CLI, web build, Chromium and locked JDKs before
running the following comparisons. Results are per implementation. The
four historical F1 failures and the earlier module failures above still
describe the old runtime.

| Scope | Command | Independently observed outcomes |
| --- | --- | --- |
| F1 | `node ci/library_probes.mjs F1` | 30 of 30 matched, including both link groups |
| F2 | `node ci/http_exchange.mjs` | Six exchanges, six demand checks, eight origin denials, four cancellation controls and six upload runs passed |
| F2 | `node ci/http2_upload.mjs` | Chromium streamed both Java 21 and 25 uploads over loopback HTTP/2 |
| F2 | `node ci/tcp_loopback.mjs` | Four transfers and two disabled profiles passed, plus VM and thread shutdown checks |
| F3 | `node ci/java_process_lifecycle_test.mjs` | 24 checks, including expected denials and platform-thread statistics |
| F4 | `node ci/foreign_memory.mjs` | Three Java 25 runs matched for memory and unary calls |
| G1 and G2 | `node ci/module_layer_browser.mjs` | 18 launches matched for exploded modules and modular JARs |

**F1.** The [BrowserFS adapter](../build-shims/browserfs-links.cjs)
implements hard links within an InMemory filesystem and follows symlinks
with a traversal limit. Other backends retain their own restrictions.
Use `node --test ci/browserfs_links_test.cjs` for broken links, cycles,
replacement and unlinking. To exercise mapped-buffer ownership, run
`node --no-deprecation --test ci/mapped_buffer_reuse_test.cjs ci/mapped_resource_test.mjs`.
Old wrappers cannot force a new mapping through a recycled address and
file descriptor. Explicit unmapping releases its retained descriptor.
Automatic cleanup uses the guest daemon without a delivery deadline.
Mappings are still copies and secure directory operations remain limited.

**F2.** HTTP requests require a VM startup grant such as
`-Ddoppio.http.origin=http://127.0.0.1:8080`. Grant only the exact origin
the guest should reach. The bridge uses Fetch without credentials,
checks the origin again at dispatch and does not follow redirects.
The [driver](../ci/library_probes/HttpExchangeProbe.java) compares a UTF-8
GET, header propagation, binary POST, timeout and future cancellation.
Chromium enforces CORS. The host caps each request and response at 16 MiB. The
[demand probe](../ci/library_probes/HttpDemandProbe.java) withholds the
last byte until the first onNext call and requests two chunks separately.
It checks that a guest cannot override a missing or different origin grant.
The bridge keeps one chunk of lookahead to distinguish a body from EOF.
The cancellation controls pause in a request accessor and cancel the
future with both interrupt settings. Neither path may reach the server.
[Halt tests](../ci/http_lifecycle_test.cjs) also cover a late response,
a pending response read and a blocked upload. VM shutdown aborts the
request and releases the reader and timer without resuming halted threads.

The [upload probe](../ci/library_probes/HttpUploadProbe.java) withholds the
last two bytes of a POST. On the native JDK and Node, a second GET must
confirm that the server has already seen the first byte. Chromium buffers
the HTTP/1.1 request, so the server sees no POST until publication finishes.
The test also blocks a virtual thread in `send`, waits for a second virtual
thread to receive a response, interrupts the first and checks that its
server connection closes. The guest cases cover both cancellation flags,
a stalled publisher, length validation and the request size limit.

For [Chromium HTTP/2](../ci/http2_upload.mjs), the test uses OpenSSL to
generate an in-memory certificate. Only the test browser trusts its
temporary key. A GET to the granted HTTPS origin establishes HTTP/2 first.
The server permits CORS and exposes the negotiated protocol through
`Timing-Allow-Origin`. The probe checks the same first-byte handshake and
Chromium's resource timing for the POST. An observed HTTP/3 connection also
qualifies for streaming, but only HTTP/2 was tested. Fetch controls protocol
negotiation. The response facade reports HTTP/1.1 and exposes no SSL session.

**Linux TCP.** A grant such as `-Ddoppio.tcp.loopback=127.0.0.1:8080`
allows a client to exchange arbitrary bytes with that single local service.
Grant it only when the guest can be trusted with the service's full protocol.
The host checks the IPv4 address and port, then connects using the fixed
loopback address and startup port. Changing a Java property cannot grant
access to a different port. No host file descriptor is passed to the guest.
The [TCP probe](../ci/library_probes/TcpLoopbackProbe.java) checks a read
timeout followed by a 32 KiB binary echo, half-close, repeated EOF, close
during a virtual-thread read and connection teardown at VM halt. A second
test server must receive no connections. The [host test](../ci/socket_host_test.cjs)
checks that halting one VM closes its idle and pending sockets while a
separate VM can still receive data. It also halts a reader directly.

**F3.** Child launch is disabled by default. On Linux Node with
`process.getBuiltinModule`, `DOPPIO_TRUSTED_PROCESS` can authorize one
absolute executable path for a trusted workload. This grants **every
argument** supported by that executable, with the Node user's privileges.
Avoid granting a shell, interpreter or guest-writable path. Children use
pipes, an empty environment and no shell. Chromium rejects launches.
Both Java shutdown and an embedder calling `JVM.halt()` stop the VM's
live children and close remaining pipes. Children that already exited
are never signalled again. This covers directly launched processes and
does not terminate process trees. Run
`node --test ci/jvm_halt_lifecycle_test.cjs` for the ordering and ownership
checks alongside the real Linux launch probe.
The [management implementation](../src/natives/sun_management.ts) tracks
platform thread IDs, live, peak and cumulative counts. Detailed thread
information, CPU accounting, deadlock detection and JMX remain open.

**F4.** Java 25 uses [arenas](../classes/modern_classlib/java/lang/foreign/Arena.java)
and segments backed by the VM heap or a byte array. Tests include scalar
and sequence layouts, structs, unions, explicit padding, nested group
and sequence offsets, byte order, overlap, bounds, alignment, read-only
access, cross-thread ownership and invalidation at close. The only tested
foreign signature is native-order `int(int)`. The guest resolves `abs`
to a fixed WebAssembly export. An arena-scoped callback goes through a
WebAssembly import and resumes the Java method handle on the guest thread.
Native comparison uses the locked Linux JDK 25. Arbitrary addresses,
dynamic libraries, C aggregates and general platform ABIs are unsupported.

**G1 and G2.** Launch explicit modules with
`--module-path mods -m app.module/app.Main`. The boot layer resolves
dependencies, package ownership, transitive reads, services and qualified
exports and opens. A public lookup can reach an unconditionally exported
class without granting the base module an additional read edge. Invalid
receivers passed to `canAccess` produce an argument error even when the
caller lacks module access.
Run `node --test ci/module_layer_test.cjs` for the
negative compiler, classpath and runtime controls. Automatic modules,
child layers, dynamic changes to access, complete descriptors and a full
JDK module image remain outside this implementation.
