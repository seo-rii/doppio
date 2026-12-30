package sun.nio.ch;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.Objects;
import java.util.Set;

/** One channel and its socket view share one granted datagram endpoint. */
final class DoppioDatagramChannel extends DatagramChannel implements DoppioReady {
  private static final int MAX_PAYLOAD = 65527;
  private final ProtocolFamily family;
  private volatile Key membership;
  private final Object reads = new Object();
  private final Object writes = new Object();
  private final Object state = new Object();
  private final SocketView view;
  private volatile boolean blocking = true;

  DoppioDatagramChannel(SelectorProvider provider) throws IOException {
    super(provider);
    family = null;
    view = new SocketView();
  }

  DoppioDatagramChannel(SelectorProvider provider, ProtocolFamily family) throws IOException {
    super(provider);
    if (Objects.requireNonNull(family) != StandardProtocolFamily.INET && family != StandardProtocolFamily.INET6)
      throw new UnsupportedOperationException("Unsupported datagram protocol family");
    this.family = family;
    view = new SocketView();
  }

  private final class SocketView extends MulticastSocket {
    SocketView() throws IOException {
      super((SocketAddress) null);
      setReuseAddress(false);
      setBroadcast(false);
    }

    @Override public void bind(SocketAddress address) throws SocketException {
      if (address == null && family == StandardProtocolFamily.INET6) {
        try { address = new InetSocketAddress(InetAddress.getByAddress(new byte[16]), 0); }
        catch (UnknownHostException error) { throw new AssertionError(error); }
      }
      super.bind(address);
    }

    private NetworkInterface membershipDevice(NetworkInterface device) throws SocketException {
      if (device != null) return device;
      NetworkInterface selected = getNetworkInterface();
      return selected.getIndex() > 0 ? selected : NetworkInterface.getByInetAddress(InetAddress.getLoopbackAddress());
    }

    @Override public void joinGroup(InetAddress group) throws IOException {
      joinGroup(new InetSocketAddress(group, 0), null);
    }

    @Override public void leaveGroup(InetAddress group) throws IOException {
      leaveGroup(new InetSocketAddress(group, 0), null);
    }

    private InetAddress socketGroup(SocketAddress address, NetworkInterface device) throws SocketException {
      if (!(address instanceof InetSocketAddress)) throw new IllegalArgumentException("Unsupported address type");
      InetAddress group = ((InetSocketAddress) address).getAddress();
      if (group == null) throw new IllegalArgumentException("Unresolved address");
      if (!group.isMulticastAddress()) throw new SocketException("Not a multicast address");
      if (isClosed()) throw new SocketException("Socket closed");
      checkScope(group, device);
      // Socket membership operations always request an any-source key.
      // A source-specific key belongs to its NIO caller until dropped.
      if (membership != null && membership.source != null && membership.group.equals(group)
          && membership.device.equals(device)) throw new IllegalStateException("Conflicting multicast membership");
      return group;
    }

    @Override public void joinGroup(SocketAddress address, NetworkInterface device) throws IOException {
      synchronized (state) {
        NetworkInterface selected = membershipDevice(device);
        InetAddress group = socketGroup(address, selected);
        if (membership != null && membership.group.equals(group) && membership.device.equals(selected))
          throw new SocketException("Already a member");
        registerGroup(group, selected, null);
      }
    }

    @Override public void leaveGroup(SocketAddress address, NetworkInterface device) throws IOException {
      synchronized (state) {
        NetworkInterface selected = membershipDevice(device);
        leaveEndpoint(socketGroup(address, selected), selected);
      }
    }

    void joinEndpoint(InetAddress group, NetworkInterface device) throws IOException {
      super.joinGroup(new InetSocketAddress(group, 0), device);
    }

    void leaveEndpoint(InetAddress group, NetworkInterface device) throws IOException {
      super.leaveGroup(new InetSocketAddress(group, 0), device);
      membership = null;
    }

    @Override public DatagramChannel getChannel() { return DoppioDatagramChannel.this; }

    @Override public void send(DatagramPacket packet) throws IOException {
      synchronized (writes) {
        if (!blocking) throw new IllegalBlockingModeException();
        super.send(packet);
      }
    }

    @Override public void receive(DatagramPacket packet) throws IOException {
      synchronized (reads) {
        if (!blocking) throw new IllegalBlockingModeException();
        super.receive(packet);
      }
    }

    @Override public void close() {
      try {
        if (view == null) super.close();
        else DoppioDatagramChannel.this.close();
      } catch (IOException ex) {
        throw new UncheckedIOException(ex);
      }
    }

    void sendBlocking(DatagramPacket packet) throws IOException { super.send(packet); }
    void closeEndpoint() { super.close(); }
  }

  private static native boolean receivePacket(DatagramSocket socket, DatagramPacket packet, boolean blocking)
      throws IOException;
  private static native boolean sendNow(DatagramSocket socket, DatagramPacket packet) throws IOException;
  private static native int readyOps(DatagramSocket socket);

  @Override public int readyOps(int interests) { return isOpen() ? readyOps(view) & interests : 0; }

  private void ensureOpen() throws ClosedChannelException {
    if (!isOpen()) throw new ClosedChannelException();
  }

  // With blocking I/O the 21 implementation runs end(false) even when
  // entering an operation on an already closed channel.
  private void ensureDataOpen() throws ClosedChannelException {
    if (!isOpen() && blocking && "21".equals(System.getProperty("doppio.java.release")))
      throw new AsynchronousCloseException();
    ensureOpen();
  }

  private InetSocketAddress address(SocketAddress address) {
    Objects.requireNonNull(address);
    if (!(address instanceof InetSocketAddress)) throw new UnsupportedAddressTypeException();
    InetSocketAddress target = (InetSocketAddress) address;
    if (target.isUnresolved()) throw new UnresolvedAddressException();
    if (family == StandardProtocolFamily.INET && !(target.getAddress() instanceof Inet4Address))
      throw new UnsupportedAddressTypeException();
    return target;
  }

  @Override public DatagramChannel bind(SocketAddress local) throws IOException {
    synchronized (state) {
      ensureOpen();
      if (view.isBound()) throw new AlreadyBoundException();
      view.bind(local == null ? null : address(local));
      return this;
    }
  }

  private void ensureBound() throws IOException {
    synchronized (state) {
      ensureOpen();
      if (!view.isBound()) view.bind(null);
    }
  }

  @Override public DatagramChannel connect(SocketAddress remote) throws IOException {
    InetSocketAddress target = address(remote);
    synchronized (state) {
      ensureOpen();
      if (view.isConnected()) throw new AlreadyConnectedException();
      view.connect(target);
      return this;
    }
  }

  @Override public DatagramChannel disconnect() throws IOException {
    synchronized (state) {
      if (isOpen()) view.disconnect();
      return this;
    }
  }

  @Override public boolean isConnected() { return isOpen() && view.isConnected(); }
  @Override public DatagramSocket socket() { return view; }

  @Override public SocketAddress getLocalAddress() throws IOException {
    ensureOpen();
    return view.getLocalSocketAddress();
  }

  @Override public SocketAddress getRemoteAddress() throws IOException {
    ensureOpen();
    return view.getRemoteSocketAddress();
  }

  // Delegate to the socket view so channel and legacy options remain coherent.
  private static final Set<SocketOption<?>> OPTIONS = Set.of(StandardSocketOptions.SO_RCVBUF,
      StandardSocketOptions.SO_SNDBUF, StandardSocketOptions.SO_REUSEADDR, StandardSocketOptions.SO_BROADCAST,
      StandardSocketOptions.IP_MULTICAST_IF, StandardSocketOptions.IP_MULTICAST_TTL, StandardSocketOptions.IP_MULTICAST_LOOP);

  @Override public Set<SocketOption<?>> supportedOptions() { return OPTIONS; }

  private void checkOption(SocketOption<?> option) throws IOException {
    if (!OPTIONS.contains(Objects.requireNonNull(option))) throw new UnsupportedOperationException();
    ensureOpen();
  }

  @Override public <T> DatagramChannel setOption(SocketOption<T> option, T value) throws IOException {
    checkOption(option);
    if (!option.type().isInstance(value) || value instanceof Integer && (Integer) value < 0)
      throw new IllegalArgumentException("Invalid option value");
    if (option == StandardSocketOptions.IP_MULTICAST_IF) view.setNetworkInterface((NetworkInterface) value);
    else if (option == StandardSocketOptions.IP_MULTICAST_TTL) view.setTimeToLive((Integer) value);
    else if (option == StandardSocketOptions.IP_MULTICAST_LOOP) view.setLoopbackMode(!(Boolean) value);
    else if (option == StandardSocketOptions.SO_BROADCAST) view.setBroadcast((Boolean) value);
    else if (option == StandardSocketOptions.SO_REUSEADDR) view.setReuseAddress((Boolean) value);
    else if (option == StandardSocketOptions.SO_RCVBUF) view.setReceiveBufferSize(Math.max(1, (Integer) value));
    else view.setSendBufferSize(Math.max(1, (Integer) value));
    return this;
  }

  @Override public <T> T getOption(SocketOption<T> option) throws IOException {
    checkOption(option);
    if (option == StandardSocketOptions.IP_MULTICAST_IF) {
      NetworkInterface device = view.getNetworkInterface();
      return device.getIndex() > 0 ? option.type().cast(device) : null;
    }
    if (option == StandardSocketOptions.IP_MULTICAST_TTL) return option.type().cast(view.getTimeToLive());
    if (option == StandardSocketOptions.IP_MULTICAST_LOOP) return option.type().cast(!view.getLoopbackMode());
    if (option == StandardSocketOptions.SO_BROADCAST) return option.type().cast(view.getBroadcast());
    if (option == StandardSocketOptions.SO_REUSEADDR) return option.type().cast(view.getReuseAddress());
    if (option == StandardSocketOptions.SO_RCVBUF) return option.type().cast(view.getReceiveBufferSize());
    return option.type().cast(view.getSendBufferSize());
  }

  private InetSocketAddress connectedPeer() throws IOException {
    ensureOpen();
    InetSocketAddress peer = (InetSocketAddress) view.getRemoteSocketAddress();
    if (peer == null) throw new NotYetConnectedException();
    return peer;
  }

  private static int capacity(ByteBuffer[] buffers, int offset, int count, boolean receiving) throws IOException {
    long size = 0;
    for (int i = offset; i < offset + count; i++) {
      ByteBuffer buffer = Objects.requireNonNull(buffers[i]);
      if (receiving && buffer.isReadOnly()) throw new IllegalArgumentException("Read-only destination");
      size += buffer.remaining();
    }
    if (!receiving && size > MAX_PAYLOAD) throw new SocketException("Datagram too large");
    return (int) Math.min(size, MAX_PAYLOAD);
  }

  private DatagramPacket take(ByteBuffer[] buffers, int offset, int count, boolean read) throws IOException {
    synchronized (reads) {
      ensureDataOpen();
      if (read) connectedPeer();
      int size = capacity(buffers, offset, count, true);
      if (read && size == 0) return null;
      ensureBound();
      byte[] bytes = new byte[size];
      DatagramPacket packet = new DatagramPacket(bytes, bytes.length);
      boolean wait = blocking, completed = false;
      if (wait) begin();
      try {
        ensureOpen();
        completed = receivePacket(view, packet, wait);
        if (!completed) return null;
        int copied = 0;
        for (int i = offset; i < offset + count && copied < packet.getLength(); i++) {
          int n = Math.min(buffers[i].remaining(), packet.getLength() - copied);
          buffers[i].put(bytes, copied, n);
          copied += n;
        }
        return packet;
      } finally {
        if (wait) end(completed);
      }
    }
  }

  @Override public SocketAddress receive(ByteBuffer dst) throws IOException {
    if (dst.isReadOnly()) throw new IllegalArgumentException("Read-only destination");
    DatagramPacket packet = take(new ByteBuffer[]{dst}, 0, 1, false);
    return packet == null ? null : packet.getSocketAddress();
  }

  @Override public int read(ByteBuffer dst) throws IOException {
    return (int) read(new ByteBuffer[]{Objects.requireNonNull(dst)}, 0, 1);
  }

  @Override public long read(ByteBuffer[] dsts, int offset, int length) throws IOException {
    Objects.checkFromIndexSize(offset, length, dsts.length);
    DatagramPacket received = take(dsts, offset, length, true);
    return received == null ? 0 : received.getLength();
  }

  private int emit(ByteBuffer[] buffers, int offset, int count, InetSocketAddress target) throws IOException {
    synchronized (writes) {
      ensureDataOpen();
      if (target == null) target = connectedPeer();
      else if (view.isConnected() && !target.equals(view.getRemoteSocketAddress())) throw new AlreadyConnectedException();
      int size = capacity(buffers, offset, count, false);
      if (size == 0 && view.isConnected()) return 0;
      ensureBound();
      byte[] data = new byte[size];
      int copied = 0;
      for (int i = offset; i < offset + count; i++) {
        ByteBuffer source = buffers[i].duplicate();
        int n = source.remaining();
        source.get(data, copied, n);
        copied += n;
      }
      DatagramPacket packet = new DatagramPacket(data, data.length, target);
      boolean wait = blocking, completed = false;
      if (wait) begin();
      try {
        ensureOpen();
        if (wait) view.sendBlocking(packet);
        else if (!sendNow(view, packet)) return 0;
        completed = true;
        // Advance only after a full datagram was accepted by the transport.
        for (int i = offset; i < offset + count; i++) buffers[i].position(buffers[i].limit());
        return size;
      } finally {
        if (wait) end(completed);
      }
    }
  }

  @Override public int send(ByteBuffer src, SocketAddress target) throws IOException {
    return emit(new ByteBuffer[]{Objects.requireNonNull(src)}, 0, 1, address(target));
  }

  @Override public int write(ByteBuffer src) throws IOException {
    return (int) write(new ByteBuffer[]{Objects.requireNonNull(src)}, 0, 1);
  }

  @Override public long write(ByteBuffer[] srcs, int offset, int length) throws IOException {
    Objects.checkFromIndexSize(offset, length, srcs.length);
    return emit(srcs, offset, length, null);
  }

  @Override public MembershipKey join(InetAddress group, NetworkInterface device) throws IOException {
    return registerGroup(group, device, null);
  }

  @Override public MembershipKey join(InetAddress group, NetworkInterface device, InetAddress source) throws IOException {
    return registerGroup(group, device, Objects.requireNonNull(source));
  }

  private static void checkSource(InetAddress group, InetAddress source) {
    if (source.isAnyLocalAddress() || source.isMulticastAddress() || group.getClass() != source.getClass())
      throw new IllegalArgumentException("Invalid multicast source");
    if (source instanceof Inet6Address) {
      int scope = ((Inet6Address) source).getScopeId();
      if (source.isLoopbackAddress() && (scope == 0 || scope == 1)) return;
    } else {
      byte[] bytes = source.getAddress();
      if (bytes[0] == 127 && bytes[1] == 0 && bytes[2] == 0 && bytes[3] == 1) return;
    }
    throw new SecurityException("Multicast source outside loopback");
  }

  // Inet6Address.equals ignores scope. Recheck it before returning a
  // cached key or changing a membership through the socket view.
  private static void checkScope(InetAddress group, NetworkInterface device) {
    if (group instanceof Inet6Address) {
      int scope = ((Inet6Address) group).getScopeId();
      if (scope != 0 && scope != device.getIndex())
        throw new SecurityException("Multicast group outside selected interface");
    }
  }

  private MembershipKey registerGroup(InetAddress group, NetworkInterface device, InetAddress source) throws IOException {
    Objects.requireNonNull(device);
    if (!group.isMulticastAddress()) throw new IllegalArgumentException("Not a multicast group");
    if (group instanceof Inet6Address && family == StandardProtocolFamily.INET)
      throw new IllegalArgumentException("IPv6 group on an IPv4 channel");
    checkScope(group, device);
    if (source != null) checkSource(group, source);
    synchronized (state) {
      ensureOpen();
      if (membership != null && membership.group.equals(group) && membership.device.equals(device)) {
        if (Objects.equals(membership.source, source)) return membership;
        throw new IllegalStateException("Conflicting multicast membership");
      }
      view.joinEndpoint(group, device);
      return membership = new Key(group, device, source);
    }
  }

  private static native void blockLoopback(DatagramSocket socket, boolean block);

  // The grant restricts the channel to one group, one interface and one
  // possible source. Filter at arrival, before queuing or reporting OP_READ.
  private final class Key extends MembershipKey {
    final InetAddress group;
    final NetworkInterface device;
    final InetAddress source;
    InetAddress blocked;

    Key(InetAddress group, NetworkInterface device, InetAddress source) {
      this.group = group;
      this.device = device;
      this.source = source;
    }

    @Override public boolean isValid() { return isOpen() && membership == this; }
    @Override public MulticastChannel channel() { return DoppioDatagramChannel.this; }
    @Override public InetAddress group() { return group; }
    @Override public NetworkInterface networkInterface() { return device; }
    @Override public InetAddress sourceAddress() { return source; }

    @Override public void drop() {
      synchronized (state) {
        if (!isValid()) return;
        try {
          view.leaveEndpoint(group, device);
        } catch (IOException error) {
          throw new UncheckedIOException(error);
        }
      }
    }

    @Override public MembershipKey block(InetAddress address) {
      synchronized (state) {
        if (!isValid() || source != null) throw new IllegalStateException();
        checkSource(group, address);
        blockLoopback(view, true);
        blocked = address;
        return this;
      }
    }

    @Override public MembershipKey unblock(InetAddress address) {
      synchronized (state) {
        if (!isValid() || blocked == null || !blocked.equals(address))
          throw new IllegalStateException();
        blockLoopback(view, false);
        blocked = null;
        return this;
      }
    }
  }

  @Override protected void implCloseSelectableChannel() {
    view.closeEndpoint();
    DoppioSelector.signal();
  }

  @Override protected void implConfigureBlocking(boolean wait) { blocking = wait; }
}
