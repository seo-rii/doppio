# UDP loopback profiles

The built-in `java.net.DatagramSocket` provider requires an explicit startup
grant. Without one, socket creation fails with `SocketException`. The TCP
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
  Unix-domain sockets and `DatagramChannel` are outside these profiles.
  Chromium has no raw UDP socket interface.

## Verification

After preparing the pinned Java toolchains and release CLI and browser
builds on Linux, run `node ci/udp_loopback.mjs`. The script writes
`build/udp-loopback-*/results.json`.

It compiles the [probe](../ci/library_probes/UdpLoopbackProbe.java) once per
JDK release. For Java 21 and 25 it checks real UDP echo and bind conflicts on
the reference JDK and Node, isolated two-way delivery on Node and Chromium,
and denial on both VM hosts with no grant. A second host endpoint observes
unauthorized sends and injects an ungranted source for the Node receive test.
The script also runs [host lifecycle tests](../ci/datagram_host_test.cjs)
for VM separation, peeking, cancellation, teardown and real port release.
These comparisons exercise the listed profiles and do not certify broader
network or Java SE conformance.
