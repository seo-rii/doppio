# UDP loopback profiles

The built-in `DatagramSocket`, `MulticastSocket` and `DatagramChannel`
providers require an explicit startup grant. Without one, opening a socket or
channel fails with `SocketException`. TCP and HTTP grants are independent.
A running Java application cannot enable UDP or change the grant with
`System.setProperty`.

| Startup property | Linux Node | Chromium |
| --- | --- | --- |
| Omitted | Disabled | Disabled |
| `-Ddoppio.udp.loopback=isolated` | VM-local IPv4 and IPv6 | VM-local IPv4 and IPv6 |
| `-Ddoppio.udp.loopback=127.0.0.1:8080` | One IPv4 loopback peer | Disabled |
| `-Ddoppio.udp.loopback=[::1]:8080` | One IPv6 loopback peer | Disabled |
| `-Ddoppio.udp.loopback=isolated:239.255.173.42:8080` | VM-local multicast and unicast | VM-local multicast and unicast |
| `-Ddoppio.udp.loopback=multicast:239.255.173.42:8080` | One IPv4 multicast group and port on loopback | Disabled |

## Address and port scope

Choose a decimal port from 1 through 65535. For a host unicast peer, use
the literal address `127.0.0.1` or `[::1]`. Quote the IPv6 option in shells
that interpret square brackets. The transport accepts no DNS names, LAN
addresses or Internet destinations. Linux host delivery requires Node with
`process.getBuiltinModule`. Chromium has no raw UDP socket interface.

A guest using a host grant may request an ephemeral bind or the named port.
Even a wildcard unicast bind opens the host socket only on the granted
loopback address. IPv6 host sockets use IPv6-only mode. The bridge checks
the source address and port of incoming host unicast packets. No Node
descriptor is exposed to guest file APIs. An address outside the grant raises
`SecurityException`. UDP source filtering does not authenticate a local
service.

All modes support two-way unicast among sockets in the same VM. Those
packets travel through private queues. Isolated modes open no host socket.
They permit explicit local ports or allocate ephemeral ports in the range
49152–65535. Different VMs can use the same ports independently, as can
separate IPv4 and IPv6 loopback binds. Sending to an unbound isolated port
can succeed without delivery.

## Multicast

The multicast profiles accept exactly one group in `239.255.0.0/16` and
one port. Plain isolated and host unicast grants deny multicast joins and
sends. A Java socket can select the guest loopback interface with
`NetworkInterface.getByInetAddress(InetAddress.getByAddress(new byte[]{127,0,0,1}))`.
Set `SO_REUSEADDR` before binding multiple receivers to the same port.

For Linux host multicast the receiver binds the exact group address and joins
on `127.0.0.1`. It accepts packets from that loopback address at any source
port. Other local processes can also join the group and read traffic. The
bridge pins the outgoing interface to loopback and sets the host multicast
TTL to zero. The Java TTL option retains the application's requested value
without increasing the host limit. Disabling local multicast delivery
suppresses transmission in these loopback-only profiles.

The providers support `IP_MULTICAST_IF`, `IP_MULTICAST_TTL` and
`IP_MULTICAST_LOOP` and the corresponding legacy socket options. NIO
membership keys support any-source and source-specific joins, block,
unblock, drop and invalidation on close. The only eligible source is
`127.0.0.1`. Group filtering takes place before queueing and reporting
read readiness.

## Behavior and limits

* Each send snapshots the selected byte range. The payload limits are
  65,507 bytes for IPv4 and 65,527 for IPv6. An empty unconnected datagram
  retains its source. A connected zero-length write emits no packet.
  A short receive buffer discards the excess bytes from one datagram.
  Subsequent receives reuse the original capacity until the application
  changes it.
* Connect selects a peer, clears previously queued data and filters arrivals.
  Disconnect preserves the local bind. The bridge handles peer selection
  above the host transport. It does not report ICMP port-unreachable events.
* `SO_TIMEOUT` applies to socket receives. Close wakes a blocked receiver.
  VM shutdown releases idle and pending sockets and cancels their timers.
* The provider offers `SO_BROADCAST`, `SO_REUSEADDR`, `SO_RCVBUF` and
  `SO_SNDBUF` through typed and legacy options. Reuse permits sharing within
  a VM when all participants opt in. Host unicast binds remain exclusive.
  Broadcast settings cannot extend the grant. Buffer sizes are hints.
  The VM limits each incoming queue to 512 datagrams, caps requested buffer
  sizes at 4 MiB and may drop packets when the queue is full.
* IPv6 multicast, broadcast delivery, IP traffic-class control and Unix-domain
  sockets are outside these profiles.

## Channels and selectors

`DatagramChannel.open()` and the `INET` and `INET6` overloads use the
default selector provider. Each channel shares one endpoint with its
`socket()` view. Binding, connecting, disconnecting, membership changes,
option changes and closing either view affect both. The socket view rejects
blocking sends and receives while the channel is nonblocking. Its receive
timeout applies only to socket operations. Interrupting a blocked channel
read closes the channel.

A scattering read consumes at most one datagram. A gathering write sends
one packet and advances the source positions on acceptance. With no queued
packet, a nonblocking receive returns `null` and a connected read returns
zero. A zero-capacity receive consumes an available packet, while a
zero-length read leaves it queued. A nonblocking host write returns zero
when the outgoing queue lacks space. An asynchronous host send error is
reported at the next send.

Datagram channels report `OP_READ` for any queued message, including an
empty datagram, and `OP_WRITE` when space is available. A VM-local event
wakes waiting selectors for a new readiness scan. The selector also handles
timeouts, wakeup, interruption and cancellation. The tests cover the
built-in providers. In-VM [pipes](network-nio.md) use the same selector
and have separate checks.

## Verification

After preparing the pinned Java toolchains and release CLI and browser builds
on Linux, run each command. The host needs IPv4 and IPv6 loopback and IPv4
multicast support on the loopback device.

| Command | Probe | Results |
| --- | --- | --- |
| `node ci/udp_loopback.mjs` | [IPv4 sockets](../ci/library_probes/UdpLoopbackProbe.java) | `build/udp-loopback-*/results.json` |
| `node ci/udp_loopback.mjs --channels` | [IPv4 channels and selectors](../ci/library_probes/UdpChannelProbe.java) | `build/udp-channels-*/results.json` |
| `node ci/udp_loopback.mjs --ipv6` | [IPv6 sockets and channels](../ci/library_probes/Udp6Probe.java) | `build/udp6-*/results.json` |
| `node ci/udp_loopback.mjs --multicast` | [Multicast and memberships](../ci/library_probes/UdpMulticastProbe.java) | `build/udp-multicast-*/results.json` |

Each command compiles its probe once per JDK release. For Java 21 and 25 the
probes compare real Linux UDP traffic on the reference JDK and Node, isolated
two-way delivery on Node and Chromium, and denial on both VM hosts without a
grant. The unicast probes inject a packet from an ungranted peer. The
multicast probe checks the entire packet sequence with an independent group
listener and sender. It also verifies denial under unicast-only grants.
[Host lifecycle tests](../ci/datagram_host_test.cjs) check VM separation,
peeking, write readiness, selector notification races, cancellation,
teardown and real port release. These comparisons do not certify broader
network or Java SE conformance.
