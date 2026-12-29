# TLS sockets on the Linux loopback transport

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

## Reproducing the comparison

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

These checks cover the specified JSSE protocol and cipher suite. They
do not establish TLS 1.3, ALPN, resumption, public CA coverage or support
for other providers. The Java 21 and 25 release profiles use the bundled
SDK provider. Its protocol and cipher suite inventory differs from the
native JDKs.
