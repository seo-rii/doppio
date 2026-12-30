# TCP channels on IPv4 and IPv6 loopback

The default selector provider supports `SocketChannel` and
`ServerSocketChannel`. Use `open()` or pass `StandardProtocolFamily.INET`
or `StandardProtocolFamily.INET6` to select a family.
Channels and their `socket()` views share the SDK socket, its grant and its
close state. This feature does not add a host permission. By default,
channel connections and listener binds are denied.

## Choosing a transport

* On Linux Node, `-Ddoppio.tcp.listen=127.0.0.1:8080` grants a listener.
  Bind explicitly to the same loopback address and port. Use port zero
  in both places for an OS-assigned port. A grant for a listener does
  not enable client connections.
* On Linux Node, `-Ddoppio.tcp.loopback=127.0.0.1:8080` allows a client
  connection to that exact service. Supply both options to let one VM
  listen and connect on a fixed port. Any process with access to the same
  loopback interface can contact a host listener.
* On Node and Chromium, `-Ddoppio.tcp.guest=127.0.0.1:8080` selects the
  isolated transport for the whole VM. It uses a fixed positive port.
  A guest cannot contact the host or another VM through this mode.
  Chromium has no raw host TCP access.

To use IPv6, replace `127.0.0.1` with `[::1]` in each grant. For example,
`-Ddoppio.tcp.loopback=[::1]:8080` accepts only the IPv6 loopback literal
on that port. Bind or connect to `InetAddress.getByName("::1")` in Java.
The host never substitutes an address from another family. The listener
is IPv6-only when bound to `::1`.

The host reads grants from startup configuration. Calling
`System.setProperty` in the guest cannot enable a transport. Channel
connections never use a WebSocket fallback. The same restrictions apply
when an application mixes classic sockets and channels.

## Selection and I/O

The VM selector receives notifications for queued accepts, completion of
asynchronous connects, inbound bytes, EOF and newly available write
capacity. After `connect` returns false, wait for `OP_CONNECT` and call
`finishConnect` to obtain the result, including a possible exception.
Each pending nonblocking connect uses one guest daemon thread. Accepted
channels start in blocking mode even if the listener is nonblocking.

A channel operation copies at most 16 KiB. Callers must handle partial
transfers. A nonblocking writer can have one chunk awaiting host
acknowledgement. The isolated receiver has a 64 KiB ring. Reads from a
full ring signal write readiness again. Stream I/O on a nonblocking
channel raises `IllegalBlockingModeException`. Socket timeouts apply to
the blocking socket view. A blocking channel read or accept can be
interrupted or closed from a different thread.

The Linux host exposes `TCP_NODELAY` and `SO_KEEPALIVE` on connected and
accepted socket channels, including values requested before connection.
The isolated transport and listener channels expose no typed socket
options. Explicit client-side bind, wildcard listeners and
Unix-domain endpoints remain unsupported.

## Asynchronous channels

`AsynchronousServerSocketChannel` and `AsynchronousSocketChannel` use the
same nonblocking TCP transports. Neither a channel group nor an executor
changes the VM's grants. The default asynchronous provider supports
`Future` and `CompletionHandler` operations, including timed reads and
writes, scattering and gathering. The blocking and asynchronous APIs
can communicate over the same endpoint.

Each group has at most one daemon event worker while operations are
pending. It uses the selector's event generation and waits until the
next notification or operation deadline. Completion handlers run on
the group's executor, leaving the event worker available even with a
one-thread completion pool. The default group uses a cached daemon pool.
An explicit executor is owned by its group. Graceful shutdown refuses
new channels and retains existing ones until close. Immediate shutdown
closes group members and reports pending operations as asynchronously
closed.

One read and one write can be outstanding at once. A timed-out operation
or cancellation without interruption disables further operations in that
direction. Cancellation with interruption closes the channel. An
ordinary timeout of `Future.get` leaves the operation pending. As with
selectable channels, callers must handle partial transfers. The same
listener, explicit client bind and option restrictions apply.

## Verification

With the release CLI and browser images, Chromium and pinned toolchains
prepared, run `node ci/tcp_channels.mjs` and
`node ci/tcp_channels.mjs --ipv6`. The
[probe](../ci/library_probes/TcpChannelProbe.java) runs the same compiled
class tree for each release on the native JDK, Linux Node and isolated
Node and Chromium. It checks selector readiness, cancellation, byte-buffer
positions, half-close, EOF, socket views, virtual-thread I/O, flow control,
asynchronous close and interruption. Additional runs exercise missing or
one-way grants. An occupied host port records any unintended connection
during the isolated and disabled tests. The harness writes outputs and
digests to `build/tcp-channels-*/results.json`.

For asynchronous channels run `node ci/tcp_channels.mjs --async` and
`node ci/tcp_channels.mjs --async --ipv6`. The
[asynchronous probe](../ci/library_probes/TcpAsyncProbe.java) checks
completion threads and attachments, pending operation errors, vectored
I/O, half-close, deadlines, cancellation and group shutdown. It uses the
same host, isolation, and denial checks. The reports are written to
`build/tcp-async4-*/results.json` and `build/tcp-async6-*/results.json`.
