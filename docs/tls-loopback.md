# TLS sockets on the Linux loopback transport

The VM supports two paths. Java code can use the retained SDK's JSSE
implementation with the existing TCP grants, or explicitly request
`TLSv1.3` under a separate [Linux Node profile](#linux-node-tls-13-and-alpn).
Both paths start without network permissions.

## SDK TLS 1.2

The default Java socket implementation carries JSSE traffic through the
same [TCP grants](tcp-channels.md) as ordinary sockets. The bundled SDK
provides the Java TLS implementation. The Linux Node process transports
the encrypted bytes. The interoperation test runs a second, independent
TLS endpoint using Node's built-in TLS library.

| Java role | VM startup option | Java operation |
| --- | --- | --- |
| Client | `-Ddoppio.tcp.loopback=127.0.0.1:8080` | Connect an `SSLSocket` to `127.0.0.1` on port 8080 |
| Listener | `-Ddoppio.tcp.listen=[::1]:0` | Bind an `SSLServerSocket` to `::1` on port 0, then read its assigned port |

The two grants are independent and disabled by default. Granting TCP
permits other byte streams to the same endpoint. A TCP grant does not
require TLS, supply a trust anchor or enable connections to other hosts.
The browser has no raw TCP interface. Fetch handles HTTPS separately.

### Reproducing the TLS 1.2 comparison

Prepare the pinned JDKs, release CLI and Java library image. On Linux with
IPv6 loopback enabled, Node 24 and OpenSSL, run `node ci/tls_loopback.mjs`.
The [Java probe](../ci/library_probes/TlsLoopbackProbe.java) uses the same
class files on each pinned JDK and on the VM for the corresponding Java
release. The [test harness](../ci/tls_loopback.mjs) saves the command
results, runtime digests and the peer's connection and byte counts under
`build/tls-loopback-*/results.json`.

The harness creates short-lived local certificate authorities and
different identities for the Java and Node peers. Only the test context
receives the generated trust store. It uses standard key managers and a
PKIX trust manager. The Java client enables HTTPS endpoint identification
for the numeric address. The Node client also verifies the numeric
address. Both servers require client certificates. Temporary keys and
stores are removed when the harness finishes.

The positive runs negotiate TLS 1.2 and
`TLS_DHE_RSA_WITH_AES_128_GCM_SHA256`. Both endpoints check the negotiated
protocol, cipher suite and peer identity. Java also checks its handshake
listener, session ID, creation time, certificates, principals, peer port
and buffer sizes. Each connection exchanges a 513-byte binary payload in
both directions.

The rejection tests use a certificate for another IP address, a trust
store containing an unrelated CA, and a client without a certificate.
They require a failed handshake, no completed handshake callback and no
application data. The disabled profile tests an ungranted connect and bind.

The retained SDK uses a JAR-based bootstrap image including `rt.jar`
and `jsse.jar`. Its JSSE provider predates TLS 1.3 and ALPN. The locked
JDKs use a modular image, so substituting those images would also require
changing bootstrap loading and class transformations. The default
`SSLContext` continues to use the SDK provider.

## Linux Node TLS 1.3 and ALPN

Use `-Ddoppio.tls13.profile=/absolute/path/profile.json` at VM startup on
Linux Node 24. The host reads the profile and its PEM files before guest
code runs. Relative paths, unrecognized settings, wildcard addresses and
mixing this profile with isolated TCP are rejected. Changing a Java
property cannot enable the provider. The VM removes the profile option
from the Java system properties.

A client connecting to a service with an explicitly trusted test CA
can use the following profile.

```json
{
  "connect": "127.0.0.1:8443",
  "ca": "/absolute/path/test-ca.pem"
}
```

Omit `ca` to use Node's configured trust roots. To present a client
certificate when requested, add a `client` object with absolute `cert`
and `key` paths. The certificate file can contain a PEM chain with the
leaf first. The host parses certificate and CA bundles at startup and
rejects an empty or malformed certificate list. A listener needs a
`server` identity. The following
profile also requires an authenticated client. Use port zero for an
OS-assigned loopback port or specify a fixed port.

```json
{
  "listen": "[::1]:0",
  "server": {
    "cert": "/absolute/path/server-chain.pem",
    "key": "/absolute/path/server-key.pem"
  },
  "ca": "/absolute/path/client-ca.pem",
  "requireClientAuth": true
}
```

A profile can specify both roles. Each permission applies to one exact
loopback endpoint. A TLS grant cannot be used to open a plaintext socket.
The TLS provider cannot use a raw TCP grant. The host keeps keys and
session tickets out of the Java socket API. The profile does not restrict
other filesystem access available to the VM. Use trusted guests and
ephemeral test credentials for the interoperability tests.

Request the protocol explicitly. Use the same context initialization
for a listener, then create a server socket with
`context.getServerSocketFactory()` and bind the exact granted address.
The client always verifies the server certificate chain and numeric
address using HTTPS endpoint identification.

```java
SSLContext context = SSLContext.getInstance("TLSv1.3");
context.init(null, null, null);
try (SSLSocket socket = (SSLSocket) context.getSocketFactory()
        .createSocket(InetAddress.getByName("127.0.0.1"), 8443)) {
    SSLParameters parameters = socket.getSSLParameters();
    parameters.setApplicationProtocols(new String[]{"http/1.1"});
    socket.setSSLParameters(parameters);
    socket.startHandshake();
    System.out.println(socket.getApplicationProtocol());
}
```

The provider uses Node TLS 1.3 for record I/O, certificate verification
and ALPN negotiation. Java receives the negotiated protocol and cipher,
certificate and principal metadata, and a non-resumable session with a
local opaque identifier. The peer chain comes from Node's certificate
API and may include the trust anchor. Node exposes the configured client
certificate even when the server did not request one. The provider uses
the signature schemes from the TLS 1.3 certificate request, exposed by
`getSharedSigalgs()`, to distinguish this case. Without a request, the
client session reports no local certificates or principal. A request
alone does not prove acceptance. Use the server's verified peer
certificate to confirm client authentication.
A server can require a client certificate, and
Java cannot turn off a host requirement. The provider rejects explicit
Java key managers, trust managers and random sources. It supports
unlayered stream sockets, visible ASCII ALPN values and the host's
standard TLS 1.3 cipher suites. It does not provide `SSLEngine`, optional
client-auth requests, custom SNI or ALPN callbacks, session resumption
or an HTTPS URL handler. HTTP messages in the probes use socket streams.

### Session metadata

Each `SSLContext` has distinct client and server session contexts.
Both are available before initialization. A successful handshake attaches
its session to the corresponding context. As in the pinned JDKs, the TLS
1.3 client indexes the initial session by ID. The server associates the
initial session with its context without adding that ID to the index.

The client cache defaults to 20,480 entries and a 24-hour timeout.
`javax.net.ssl.sessionCacheSize` sets its initial capacity. A zero size
or timeout removes that limit. Capacity pressure evicts the least recently
accessed entries without invalidating open connections. ID lookup and
enumeration expire entries according to their creation times. Explicit
invalidation detaches the session. Neither action closes the socket or
removes bound values. A binding listener receives the unbind event upon
replacement or removal. Cache reads affect eviction order and leave the
session's last connection time unchanged.

Node manages the TLS tickets. Java indexes metadata for initial connections
only. The Java cache does not contain post-handshake ticket sessions, so
its ID enumeration can differ from JSSE after a read. Session IDs are
local to the provider. A cache hit never skips peer verification or
resumes a cryptographic session.

### Reproducing the TLS 1.3 comparison

Run `node ci/tls_loopback.mjs --tls13` and
`node --no-deprecation --test ci/tls13_host_test.cjs`. The 44 comparisons
on JDK 21 and 25 and the release CLI include authenticated IPv4 and IPv6
connections, both socket roles, mutual authentication, server-only
authentication with and without a configured client identity,
real HTTP/1.1 requests and responses, certificate and ALPN rejection,
timeouts, and denied or absent permissions. They also check session
lookup, eviction across three open connections, expiration, explicit
invalidation and listener notifications. Host tests exercise malformed
profiles and confirm that a connected socket cannot read or write
plaintext before authentication. Results and digests are stored under
`build/tls13-loopback-*/results.json`.
