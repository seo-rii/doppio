# UDP loopback profiles

The built-in `DatagramSocket` and `DatagramChannel` providers require an
explicit startup grant. Without one, opening either fails with
`SocketException`. The TCP
and HTTP grants do not grant UDP access. A running Java application cannot
enable UDP or switch endpoints with `System.setProperty`.

| Startup property | Linux Node | Chromium |
| --- | --- | --- |
| Omitted | Disabled | Disabled |
| `-Ddoppio.udp.loopback=isolated` | VM-local datagrams | VM-local datagrams |
| `-Ddoppio.udp.loopback=127.0.0.1:8080` | One real IPv4 loopback peer plus VM-local traffic | Disabled |

## Address and port scope

Replace `8080` with the decimal port of a local UDP service you intend the
guest to use. The host property accepts only the literal IPv4 address
`127.0.0.1` and one port from 1 through 65535. It grants no DNS, LAN or
Internet access. The Linux transport requires a Node runtime with
`process.getBuiltinModule`.

A guest may request an ephemeral bind or the named port. Even a wildcard
bind opens the host socket only on `127.0.0.1`. The bridge sends host traffic
to the fixed startup endpoint and checks the source address and port of
incoming host packets. No Node descriptor is exposed to guest file APIs.
A request outside the grant raises `SecurityException`. UDP source filtering
does not authenticate the local service.

Both modes support two-way communication among sockets in the same VM.
Their packets travel through per-VM queues and never leave the process.
Isolated mode opens no host socket. It permits explicit local ports or
allocates ephemeral ports in the range 49152–65535. Different VMs can use
the same port numbers independently. A send to an unbound isolated port
can succeed without delivery.

## Behavior and limits

* Each send snapshots the selected byte range. The maximum IPv4 payload is
  65,507 bytes. Empty datagrams retain their source. A short receive buffer
  discards the excess bytes from that datagram. Subsequent receives reuse
  the original capacity until the application changes it.
* Connect selects a peer, clears previously queued data and filters arrivals.
  Disconnect preserves the local bind. The bridge handles peer selection
  above the host transport. It does not report ICMP port-unreachable events.
* `SO_TIMEOUT` applies to receive. Close wakes a blocked receiver, and VM
  shutdown releases idle and pending sockets and cancels their timers.
* The built-in provider offers `SO_BROADCAST`, `SO_REUSEADDR`, `SO_RCVBUF`
  and `SO_SNDBUF` through typed and legacy options. Reuse permits sharing
  within a VM when all participants opt in. Host binds remain exclusive.
  Broadcast settings cannot extend the address grant. Buffer sizes are
  hints. The VM limits each incoming queue to 512 datagrams, caps requested
  buffer sizes at 4 MiB and may drop packets when the queue is full.
* IPv6 transport, multicast, broadcast delivery, IP traffic-class control,
  and Unix-domain sockets are outside these profiles. Chromium has no
  raw UDP socket interface.

## Channels and selectors

`DatagramChannel.open()` and the `INET` overload use the default selector
provider. Each channel shares one endpoint with its `socket()` view.
Binding, connecting, disconnecting, option changes and closing either
view affect both. The socket view rejects blocking sends and receives
while the channel is in nonblocking mode. Its receive timeout applies only
to socket operations. Interrupting a blocked channel read closes the channel.

A scattering read consumes at most one datagram. A gathering write sends
one packet and advances the source positions on acceptance. With no queued
packet, a nonblocking receive returns `null` and a connected read returns
zero. A zero-capacity receive consumes an available packet, while a
zero-length read leaves it queued. A nonblocking host write returns zero
when the outgoing queue lacks space. An asynchronous host send error is
reported at the next send.

The default selector accepts channels that implement the VM readiness
contract. Datagram channels report `OP_READ` for any queued message,
including an empty datagram, and `OP_WRITE` when space is available.
A VM-local event wakes waiting selectors for a new readiness scan.
The selector also handles timeouts, wakeup, interruption and cancellation.
These checks cover the built-in IPv4 datagram provider. They do not cover
custom channel or socket providers or multicast membership. In-VM
[pipes](network-nio.md) use the same selector and have separate checks.

## Verification

After preparing the pinned Java toolchains and release CLI and browser
builds on Linux, run both commands.

| Command | Probe | Results |
| --- | --- | --- |
| `node ci/udp_loopback.mjs` | [Sockets](../ci/library_probes/UdpLoopbackProbe.java) | `build/udp-loopback-*/results.json` |
| `node ci/udp_loopback.mjs --channels` | [Channels and selectors](../ci/library_probes/UdpChannelProbe.java) | `build/udp-channels-*/results.json` |

Each command compiles its probe once per JDK release. For Java 21 and 25
the probes check real UDP echo, socket bind conflicts and channel readiness on
the reference JDK and Node, isolated two-way delivery on Node and Chromium,
and denial on both VM hosts with no grant. A second host endpoint observes
unauthorized sends and injects an ungranted source for the Node receive test.
The script also runs [host lifecycle tests](../ci/datagram_host_test.cjs)
for VM separation, peeking, write readiness, selector notification races,
cancellation, teardown and real port release.
These comparisons exercise the listed profiles and do not certify broader
network or Java SE conformance.
