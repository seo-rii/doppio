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
[Socket](../src/SocketHost.ts) to one explicitly granted IPv4 or IPv6 loopback port.
HTTP, TCP clients, TCP listeners and UDP use independent startup grants.
All default to disabled. Linux Node supports IPv4 and IPv6 loopback bind, listen
and accept, [UDP loopback](udp-loopback.md) with a single peer or scoped
multicast group, and [authenticated TLS](tls-loopback.md).
Both hosts also provide isolated TCP streams and datagrams inside one
guest VM. [TCP channels](tcp-channels.md), [UDP channels](udp-loopback.md)
and [pipes](network-nio.md) use the same guest selector. Chromium has no raw
TCP or UDP interface.

## F3 Processes and management

Node exposes spawn, while this page has no Node process binding.
[ProcessHandle](../classes/modern_classlib/java/lang/ProcessHandle.java)
covers selected current and parent metadata. The
[UNIXProcess bridge](../src/natives/java_lang.ts) originally rejected
launch and lacked wait and destroy. Separate actual child exit, stream closure and cancellation
from [management counters](../src/natives/sun_management.ts), some of which
are synthetic or unavailable.

## F4 Foreign interfaces

Both hosts expose WebAssembly. Linux Node can run explicitly registered
JNI methods through the [optional native bridge](jni.md). Chromium rejects
operating-system shared libraries. The foreign memory and linker API has
its own symbol and pointer policy. A JNI registration does not make a
numeric address executable through the foreign linker.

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
| F2 | `node ci/websocket_loopback.mjs` | Six WebSocket comparisons and four disabled profiles on JDK 21 and 25 |
| F2 | `node ci/tcp_loopback.mjs` | Four transfers and two disabled profiles passed, plus VM and thread shutdown checks |
| F3 | `node ci/java_process_lifecycle_test.mjs` | 24 checks, including expected denials and platform-thread statistics |
| F4 | `node ci/foreign_memory.mjs` | Java 25 on native, Node and Chromium checks memory, layout handles and scalar calls |
| G1 and G2 | `node ci/module_layer_browser.mjs` | 48 launches matched for explicit and automatic modules, dynamic access and service loading |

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

**WebSocket clients.** Node 24 and Chromium use their built-in WebSocket
clients. Each VM starts with no grant. To allow one endpoint, pass a
startup option such as `-Ddoppio.websocket.uri=ws://127.0.0.1:8080/echo`.
The entire URI must match, including the explicit port (1 through 65535)
and path. A path can contain ASCII letters, digits, slash, period,
underscore, tilde and hyphen. Paths that require normalization, queries,
fragments, credentials, DNS names, other addresses and `wss` are rejected.
A Java property change, an HTTP origin or a TCP grant cannot enable
WebSockets.

Grant access only to a trusted service in a trusted host context. Browser
WebSocket handshakes use browser origin and cookie policy. A browser can
send its own cookies even though the Java API cannot supply headers.
The comparison uses a fresh Chromium context without preloaded cookies.
The server rejects cookies or authorization and accepts upgrades only
at the selected loopback path. Browser security policy can still block
a connection. Custom headers, a Java cookie handler, an authenticator,
an explicit proxy and local address selection are unsupported. The host
chooses the transport, dispatcher and scheduling of network I/O.

The [comparison](../ci/library_probes/WebSocketProbe.java) checks
subprotocol negotiation, text and binary round trips, buffer positions,
listener demand, error callbacks, abort and close in both directions.
One guest daemon thread serializes listener calls. Incoming messages are
complete (`last=true`). Outgoing fragments are combined until `last=true`.
A send future indicates acceptance by the local buffer or host. The
receive queue holds up to 256 events and 4 MiB of payload. Outgoing
messages and the host's pending send buffer are bounded at 4 MiB.
For in-memory text the VM counts two bytes per UTF-16 code unit. Host
sends also check UTF-8 byte size. Demand controls Java callback delivery,
while the browser or Node can continue receiving messages. Queue overflow
fails the operation. These limits do not constrain the host's allocation
of an incoming message before it reaches Java.

The host handles control frames and the peer close reply. It cannot
expose ping or pong callbacks, application ping or pong sends, individual
wire fragments, or a delayed close reply via a listener's completion stage.
Applications can send close code 1000 or 3000 through 4999. Abort stops
delivery and requests host closure. The WebSocket API cannot force a TCP
reset or expose handshake response headers. Run
`node --no-deprecation --test ci/websocket_host_test.cjs` for grant,
cancellation, queue bounds, shutdown, redirect and opening timeout checks.

**Linux TCP.** A grant such as `-Ddoppio.tcp.loopback=127.0.0.1:8080`
allows a client to exchange arbitrary bytes with that single local service.
Grant it only when the guest can be trusted with the service's full protocol.
The host checks the numeric address and port, then connects using the fixed
loopback address and startup port. Changing a Java property cannot grant
access to a different port. No host file descriptor is passed to the guest.
The [TCP probe](../ci/library_probes/TcpLoopbackProbe.java) checks a read
timeout followed by a 32 KiB binary echo, half-close, repeated EOF, close
during a virtual-thread read and connection teardown at VM halt. A second
test server must receive no connections. The [host test](../ci/socket_host_test.cjs)
checks that halting one VM closes its idle and pending sockets while a
separate VM can still receive data. It also halts a reader directly.

**Linux TCP listeners.** Enable a separate listener with
`-Ddoppio.tcp.listen=127.0.0.1:8080`. Bind explicitly to
`new InetSocketAddress(InetAddress.getLoopbackAddress(), 8080)` in Java.
A port of `0` in both places requests an OS-assigned loopback port.
For IPv6 use `-Ddoppio.tcp.listen=[::1]:8080` and bind to
`new InetSocketAddress(InetAddress.getByName("::1"), 8080)`.
The VM rejects wildcard addresses, address-family mismatches and requests
for other ports. A client grant alone cannot open a listener.
Using both host TCP directions in one VM requires both grants.

Any local process with access to the same loopback interface may connect.
Grant a port only to a guest trusted to handle local connections there.
The Node host uses an exclusive listener and admits peers only from the
granted literal, `127.0.0.1` or `::1`. Its queue holds up to the requested backlog, capped at
128 paused connections. `ServerSocket.close()` releases the port, queued
connections and pending accepts. Already accepted streams belong to their
own sockets. VM halt releases streams and listeners, including operations
whose Java threads are waiting. Client-side explicit bind, raw browser TCP
and non-loopback interfaces remain outside this transport.

**VM-local sockets.** Use `-Ddoppio.tcp.guest=127.0.0.1:8080` on Chromium
or Node to run a server and its clients entirely inside one VM. Use the
same fixed port in the guest. This mode takes precedence over host grants
and browser WebSockets. A missing listener, an invalid grant or a mismatched
endpoint cannot fall back to host I/O. Separate VMs have independent port
namespaces. Each direction has a 64 KiB receive buffer. A writer waits when
the buffer fills and resumes when the receiver makes room. Reading an
output shutdown delivers the remaining bytes before EOF. This mode provides
Java stream and listener behavior without OS sockets or cross-VM traffic.

Run `node ci/tcp_server.mjs` after building the CLI and browser images.
It compares [the same Java probe](../ci/library_probes/TcpServerProbe.java)
on JDK 21, JDK 25 and Node. It covers address reporting, duplicate bind,
accept and read timeout recovery, queued connects, a virtual worker,
binary transfer, half-close, repeated EOF and a blocked accept interrupted
by listener close. Chromium and ungranted Node runs check denial. Both hosts
also run the worker exchange in VM-local mode while a real listener occupies
the same numeric port and must receive zero connections.
[Host tests](../ci/server_socket_host_test.cjs) also exercise real local
peers, per-VM ownership and halt during listen. Run
`node ci/tcp_loopback.mjs` for the separate client regression suite.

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

**F4.** Java 25 [arenas](../classes/modern_classlib/java/lang/foreign/Arena.java)
own VM allocations. Segments can also share the storage of byte, char,
short, int, long, float and double arrays. The
[probe](../ci/library_probes/ForeignProbe.java) checks bidirectional
mutations, typed copies with overlap and byte swapping, alignment,
read-only views, confinement and expiry. Layout handles accept open
sequence coordinates and signed strides. The enclosing layout must fit
when slicing. Further cases cover inferred sequence shapes, slicing and
prefix allocators, and terminated UTF-8, UTF-16 and UTF-32 strings.

The controlled [WebAssembly bridge](../src/ForeignCalls.ts) transports
native-order scalars and preserves 64-bit integer values as two words.
It exposes integer absolute value and selected single and double precision
math functions. An upcall stub accepts up to 32 scalar arguments and a
scalar or void result. Its arena stays acquired until the guest callback
has returned. The tests use the pinned Linux JDK 25 for comparison.

A numeric address has zero accessible bytes and cannot grant permission
to invoke a function. A typed target can be recovered through a tracked
pointer slot only within the original allocation's bounds, access rights
and lifetime. Copying raw bytes does not transfer those rights. On Linux Node, [scalar shared-library calls](jni.md#java-25-scalar-library-lookup)
use a separate grant per library and exact signature. The helper resolves
only the registered symbols and can capture C errno. The [Node-API binding](jni.md#java-25-in-process-c-calls)
also supports aggregate arguments and returns, promoted variadic arguments
and synchronous native callbacks. Pointer translation is restricted to
live argument storage. Other platform ABIs remain open.

**JNI.** The [JNI comparison](../ci/jni_bridge.mjs) builds the helper
against the pinned JDK 25 headers. It checks calls into the same shared
object from both native JDKs and Doppio on Linux. The in-process tests
attach daemon and ordinary pthreads, join their Java threads, release
monitors at detach and verify two-way changes to direct buffer bytes.
Separate controls cover
missing registration, a rejected version, a denied symbol and Chromium.
The [bridge guide](jni.md) describes the lifecycle and unresolved operations.

**G1 and G2.** Launch a module using
`--module-path mods -m app.module/app.Main`. The boot layer resolves
explicit and automatic modules, including manifest and filename-derived
names. It tracks package ownership, transitive reads and qualified
exports and opens. Caller checks apply to `addReads`, `addExports`,
`addOpens` and `addUses`. The [access fixtures](../ci/module_layer_browser.mjs)
observe grants and denials before and after updates. A public lookup can
reach unconditionally exported classes without changing the read graph.

[Service discovery](../src/ModuleServices.ts) respects the requested
class loader and its parents. Loader-based discovery processes named
providers before the class path, filters duplicate declarations and
preserves the distinction between reload and cached iteration.
`findFirst()` uses the same cache and returns an empty optional when
no provider is visible. Lazy `ServiceLoader.stream()` is still open. Layer
lookup stays within the resolved modules. Run
`node --test ci/module_layer_test.cjs` for the compiler, class-path and
runtime controls. User-defined layers, full module descriptors and a
complete JDK module image remain open.
