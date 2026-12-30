# Network, TLS and NIO compatibility

The release VM and compiler bootstrap image share the class transformations in
[`NetworkOverlays.ts`](../src/NetworkOverlays.ts). They add declarations to the
retained SDK and dispatch through its existing providers. Java helpers live in
[`classes/modern_classlib`](../classes/modern_classlib). Loading these APIs
does not grant access to a socket, host interface, file or HTTP origin.

## What the probes exercise

| Area | Contracts compared on native Java and both guest hosts |
| --- | --- |
| HTTP | HEAD request copies, local-address reset, shutdown, termination, closed-client errors, response labels and body capacity across multiple deliveries |
| NIO | Charset overloads, UTF-32 byte order, pipe transfers, backpressure, selection masks, consumer dispatch, protocol-family provider defaults, path-based filesystem lookup, attribute queries, mapping lifetime and persistence |
| Network values | Explicit and default authenticator callbacks, request fields, HTTP proxy selection, URI handlers, protocol-specific caches, charset-based form conversion, interface enumeration and literal parsing |
| Socket providers | Per-instance option dispatch, callback counts, closed/error paths, unmodifiable option sets, group membership, protocol-family enumeration and exception causes |
| TLS | Parameter snapshots and validation, handshake status, unsigned sequence numbers, exception causes, absent session handling, provider defaults and overrides |

The five comparison scripts compile an isolated class tree for each applicable
release. They check source and bytecode digests and compare the same tree on the
pinned native JDK, release CLI and Chromium. Java 25-only probes cover the newer
HTTP limits, address literals, mapped segments, UTF-32 fields and TLS session
extensions. Use the prepared toolchains and built CLI and web images.

```sh
node ci/java_http_lifetime_test.mjs
node ci/java_nio_operations_test.mjs
node ci/java_network_values_test.mjs
node ci/java_socket_providers_test.mjs
node ci/java_tls_values_test.mjs
```

The scripts record 60 executions and 438 output lines across the five
`build/java-*-results.json` reports. Each probe also checks assertions that
produce no output on success. The broader transport and memory checks run with
`node ci/http_exchange.mjs`, `node ci/tcp_loopback.mjs` and
`node ci/foreign_memory.mjs`.

## Host and provider boundaries

* [TCP channels](tcp-channels.md) reuse the existing TCP grants for both
  blocking operations and nonblocking selection. Run
  `node ci/tcp_channels.mjs` and `node ci/tcp_channels.mjs --ipv6` for JDK
  21 and 25 comparisons. Add `--async` to either command to compare
  asynchronous client and listener channels, channel groups, operation
  deadlines and cancellation. The guest loopback interface is `lo` with index 1.
  `node ci/java_loopback_interfaces_test.mjs` checks address lookups,
  interface flags and prefix lengths.

* A client tracks accepted exchanges through completion. Graceful shutdown
  refuses new sends, and immediate shutdown cancels remaining futures. The
  existing Fetch origin grant and transport limits still apply. Fetch cannot
  bind a local address. A client with a non-null explicit address rejects the
  send before host I/O. Setting the builder address to null restores ordinary
  routing. The host exposes no portable connection label.
* WebSocket handshakes use an independent exact-URI grant, such as
  `-Ddoppio.websocket.uri=ws://127.0.0.1:8080/echo`. The client tracks
  the opening future until completion. An open socket has its own
  listener, demand count and close lifecycle. Run
  `node ci/websocket_loopback.mjs` for native, Node and Chromium comparisons
  and `node --no-deprecation --test ci/websocket_host_test.cjs` for host
  limits and cleanup. See [WebSocket clients](host-feasibility.md#implemented-host-profiles)
  before enabling transport, especially in a browser with stored cookies.
* Form decoding uses the requested release's handling of signed and non-ASCII
  escapes. Address literals are parsed without DNS. A named IPv6 scope must
  identify a compatible interface in the guest. The streams enumerate the
  VM's virtual interface data. They do not inspect the host network.
* Socket metadata and option support belong to the selected implementation.
  The base socket implementations advertise no typed options. The tests
  install providers through the protected constructors, including a datagram
  provider that records group membership calls. The
  [Linux TCP host](host-feasibility.md#implemented-host-profiles) supports
  client and server sockets on IPv4 and IPv6 loopback with independent startup
  grants. `-Ddoppio.tcp.guest=127.0.0.1:8080` selects a VM-local transport
  on Node or Chromium. Run `node ci/tcp_server.mjs` for both comparisons.
  The UNIX protocol-family constant does not enable Unix-domain endpoints.
  The [datagram provider](udp-loopback.md) supports VM-local delivery and
  a separately granted Linux Node UDP loopback peer.
* [TLS sockets](tls-loopback.md) use the existing TCP grants. On Linux,
  `node ci/tls_loopback.mjs` compares authenticated JSSE client and server
  connections with an independent Node TLS peer, including rejected
  certificates and denied host access. For TLS 1.3 and ALPN, the Linux
  Node host can provide a separate [TLS-only profile](tls-loopback.md#linux-node-tls-13-and-alpn).
  Run `node ci/tls_loopback.mjs --tls13` for comparisons.
* TLS parameter objects preserve defensive copies. The HTTP client copies
  packet size and retransmission preferences and applies the JDK's HTTP-specific
  parameter selection. The default engine and socket application-protocol
  methods, status responses and session exporters require provider overrides.
  The probes verify the JDK exceptions for providers that omit them. Fetch owns
  HTTPS negotiation and does not expose its TLS session or keys.
* `Pipe.open()` creates two channels backed by an in-VM byte stream. It
  uses up to sixteen 4 KiB pages per pipe and opens no host descriptor.
  Neither end needs a network grant. The source reads across writes and
  consumes queued bytes before EOF. A full sink waits for space in
  blocking mode. Nonblocking writes may transfer a prefix or return zero.
  The default selector reports readiness for data, free pages, EOF and
  a broken pipe. The [pipe comparison](../classes/modern_fixture/NioPipes.java)
  also exercises close and interruption while each end is blocked.
* File operations use installed providers, then the supplied class loader.
  Archive and link behavior remains provider-specific. The built-in file
  channel maps through its existing mapped buffer, so a single mapping is
  subject to buffer and VM address-space limits. Slices share the arena,
  mapping and read-only state. Closing the arena invalidates its segments
  and invokes the available buffer cleaner. Load and force operate on the
  backing mapping. Unload remains advisory because guest mappings stay
  resident. An arbitrary channel or selector provider must implement its
  optional mapping or protocol-family support.
