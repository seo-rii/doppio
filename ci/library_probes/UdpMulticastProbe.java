package classes.modern_test;

import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.util.List;
import static java.net.StandardSocketOptions.*;
import static java.nio.channels.SelectionKey.OP_READ;

/** All multicast transmissions select the loopback interface and TTL zero. */
@SuppressWarnings({"deprecation", "removal"})
public class UdpMulticastProbe {
  static final int WAIT = 5000;
  static InetAddress loop, group, wrong;
  static InetSocketAddress endpoint;
  static NetworkInterface device;
  static int port;
  static ProtocolFamily family;
  static boolean ipv6, hostTransport, unreachable;

  interface Action { void run() throws Exception; }

  static void check(boolean condition, String label) {
    if (!condition) throw new AssertionError(label);
  }

  static void expect(Class<? extends Throwable> type, Action action) throws Exception {
    try {
      action.run();
      throw new AssertionError("Missing " + type.getName());
    } catch (Exception failure) {
      if (failure.getClass() != type) throw failure;
    }
  }

  static InetAddress group(int last) throws Exception {
    if (ipv6) {
      byte[] ip = new byte[16];
      ip[0] = (byte) 255;
      ip[1] = 17;
      ip[12] = 1;
      ip[13] = 0x73;
      ip[15] = (byte) last;
      return Inet6Address.getByAddress(null, ip, device);
    }
    return InetAddress.getByAddress(new byte[]{(byte) 239, (byte) 255, (byte) 173, (byte) last});
  }

  static DatagramPacket packet(int value) throws Exception {
    return new DatagramPacket(new byte[]{(byte) value}, 1, endpoint);
  }

  static MulticastSocket receiver() throws Exception {
    var socket = new MulticastSocket((SocketAddress) null);
    socket.setReuseAddress(true);
    socket.bind(new InetSocketAddress(port));
    socket.setSoTimeout(WAIT);
    socket.joinGroup(endpoint, device);
    return socket;
  }

  static MulticastSocket sender() throws Exception {
    var socket = new MulticastSocket(new InetSocketAddress(loop, 0));
    socket.setNetworkInterface(device);
    socket.setTimeToLive(0);
    socket.setLoopbackMode(false);
    check(device.equals(socket.getNetworkInterface()) && socket.getTimeToLive() == 0
        && !socket.getLoopbackMode(), "explicit loopback sender");
    return socket;
  }

  static void receive(DatagramSocket socket, int expected, int source) throws Exception {
    DatagramPacket data = new DatagramPacket(new byte[4], 4);
    socket.receive(data);
    check(data.getAddress().equals(loop) && data.getPort() == source && data.getLength() == 1
        && data.getData()[0] == expected, "multicast source or payload");
  }

  static void noRoute(Action operation) throws Exception {
    try {
      operation.run();
      throw new AssertionError("Expected an unreachable IPv6 multicast route");
    } catch (SocketException error) {
      if (error.getClass() != SocketException.class || !"Network is unreachable".equals(error.getMessage())) throw error;
    }
  }

  static void classic() throws Exception {
    try (var legacy = new MulticastSocket((SocketAddress) null)) {
      check(legacy.getInterface().isAnyLocalAddress() && legacy.getNetworkInterface().getIndex() == 0
          && legacy.getOption(IP_MULTICAST_IF) == null && legacy.getTimeToLive() == 1, "interface defaults");
      legacy.setInterface(loop);
      check(legacy.getInterface().equals(loop) && device.equals(legacy.getNetworkInterface()), "legacy interface");
      legacy.setTTL((byte) 255);
      check(legacy.getTTL() == -1 && legacy.getTimeToLive() == 255, "signed TTL");
      legacy.setTimeToLive(0);
      legacy.setNetworkInterface(device);
      if (ipv6) {
        Inet6Address address = (Inet6Address) legacy.getInterface();
        check(address.getScopeId() == 0 && address.getScopedInterface() == null, "explicit IPv6 interface address");
      }
      legacy.joinGroup(group);
      legacy.leaveGroup(group);
    }
    try (var first = receiver(); var second = new DatagramSocket((SocketAddress) null); var tx = sender()) {
      if (ipv6) {
        Inet6Address address = (Inet6Address) tx.getInterface();
        check(address.getScopeId() == device.getIndex() && device.equals(address.getScopedInterface()), "IPv6 device scope");
      }
      check(tx.supportedOptions().containsAll(List.of(IP_MULTICAST_IF, IP_MULTICAST_TTL, IP_MULTICAST_LOOP)),
          "multicast options");
      check(tx.getOption(IP_MULTICAST_TTL) == 0 && tx.getOption(IP_MULTICAST_LOOP)
          && device.equals(tx.getOption(IP_MULTICAST_IF)), "legacy to typed");
      tx.setOption(IP_MULTICAST_TTL, 255);
      tx.setOption(IP_MULTICAST_LOOP, false);
      check(tx.getTimeToLive() == 255 && tx.getLoopbackMode(), "typed to legacy");
      expect(IllegalArgumentException.class, () -> tx.setOption(IP_MULTICAST_TTL, 256));
      tx.setOption(IP_MULTICAST_TTL, 0);
      tx.setOption(IP_MULTICAST_LOOP, true);
      tx.setOption(IP_MULTICAST_IF, device);
      second.setReuseAddress(true);
      second.bind(new InetSocketAddress(port));
      second.setSoTimeout(WAIT);
      second.joinGroup(endpoint, device);
      expect(SocketException.class, () -> first.joinGroup(endpoint, device));
      try {
        tx.send(packet(17));
      } catch (SocketException error) {
        if (!ipv6 || !hostTransport || error.getClass() != SocketException.class
            || !"Network is unreachable".equals(error.getMessage())) throw error;
        unreachable = true;
      }
      if (unreachable) {
        first.setSoTimeout(75);
        second.setSoTimeout(75);
        expect(SocketTimeoutException.class, () -> receive(first, 17, tx.getLocalPort()));
        expect(SocketTimeoutException.class, () -> receive(second, 17, tx.getLocalPort()));
        noRoute(() -> tx.connect(endpoint));
        check(!tx.isConnected(), "failed connect retained");
      } else {
        receive(first, 17, tx.getLocalPort());
        receive(second, 17, tx.getLocalPort());
      }
      first.leaveGroup(endpoint, device);
      expect(SocketException.class, () -> first.leaveGroup(endpoint, device));
      second.leaveGroup(endpoint, device);
    }
    System.out.println(unreachable ? "multicast | options | unreachable | leave"
        : "multicast | loopback | options | fanout | leave");
  }

  static void emit(DatagramChannel tx, int value) throws Exception {
    ByteBuffer data = ByteBuffer.wrap(new byte[]{(byte) value});
    if (unreachable) {
      noRoute(() -> tx.send(data, endpoint));
      check(data.position() == 0, "failed send retained");
    } else check(tx.send(data, endpoint) == 1 && data.position() == 1, "multicast send");
  }

  static void selected(Selector s, DatagramChannel rx, int value, SocketAddress source) throws Exception {
    if (unreachable) {
      check(s.select(75) == 0 && rx.receive(ByteBuffer.allocate(1)) == null, "no phantom delivery");
      return;
    }
    check(s.select(WAIT) == 1 && s.selectedKeys().iterator().next().isReadable(), "multicast readiness");
    s.selectedKeys().clear();
    ByteBuffer data = ByteBuffer.allocateDirect(3);
    check(source.equals(rx.receive(data)) && data.position() == 1 && data.get(0) == value, "channel source");
  }

  static void membershipViews() throws Exception {
    try (var ch = DatagramChannel.open(family)) {
      var socket = ch.socket();
      var unresolved = InetSocketAddress.createUnresolved("multicast.invalid", port);
      expect(IllegalArgumentException.class, () -> socket.joinGroup(unresolved, device));
      expect(IllegalArgumentException.class, () -> socket.leaveGroup(unresolved, device));
      var source = ch.join(group, device, loop);
      check(ch.getLocalAddress() == null && !socket.isBound(), "membership caused an implicit bind");
      expect(IllegalStateException.class, () -> socket.joinGroup(endpoint, device));
      expect(IllegalStateException.class, () -> socket.leaveGroup(endpoint, device));
      check(source.isValid() && ch.join(group, device, loop) == source, "source membership changed through socket");
      source.drop();
      check(!source.isValid(), "source drop");
      socket.joinGroup(endpoint, device);
      var any = ch.join(group, device);
      check(any.isValid() && any.sourceAddress() == null, "socket membership after source drop");
      socket.leaveGroup(endpoint, device);
      check(!any.isValid() && ch.getLocalAddress() == null, "unbound socket leave");
    }
  }

  static void deniedCachedScope() throws Exception {
    // Inet6Address equality ignores the zone. The grant must still check it
    // when reusing a key, including through the socket view.
    var other = Inet6Address.getByAddress(null, group.getAddress(), device.getIndex() + 1);
    var outside = new InetSocketAddress(other, port);
    try (var ch = DatagramChannel.open(family)) {
      var key = ch.join(group, device);
      expect(SecurityException.class, () -> ch.join(other, device));
      expect(SecurityException.class, () -> ch.socket().joinGroup(outside, device));
      expect(SecurityException.class, () -> ch.socket().leaveGroup(outside, device));
      check(key.isValid() && ch.join(group, device) == key, "wrong scope changed membership");
    }
  }

  static void channels() throws Exception {
    membershipViews();
    try (var rx = DatagramChannel.open(family);
         var tx = DatagramChannel.open(family); var s = Selector.open()) {
      check(tx.getOption(IP_MULTICAST_IF) == null, "channel default interface");
      tx.setOption(IP_MULTICAST_IF, device).setOption(IP_MULTICAST_TTL, 0).setOption(IP_MULTICAST_LOOP, true);
      tx.bind(new InetSocketAddress(loop, 0));
      check(tx.getOption(IP_MULTICAST_TTL) == 0 && tx.getOption(IP_MULTICAST_LOOP)
          && device.equals(tx.getOption(IP_MULTICAST_IF)), "channel options");
      expect(IllegalArgumentException.class, () -> tx.setOption(IP_MULTICAST_TTL, -1));
      rx.setOption(SO_REUSEADDR, true).bind(new InetSocketAddress(port));
      rx.configureBlocking(false);
      rx.register(s, OP_READ);
      expect(IllegalArgumentException.class, () -> rx.join(loop, device));
      var key = rx.join(group, device);
      check(key.isValid() && key.channel() == rx && group.equals(key.group()) && key.sourceAddress() == null
          && device.equals(key.networkInterface()) && rx.join(group, device) == key, "any-source membership");
      expect(IllegalStateException.class, () -> rx.join(group, device, loop));
      expect(IllegalStateException.class, () -> key.unblock(loop));
      check(key.block(loop) == key && key.block(loop) == key, "block");
      emit(tx, 33);
      check(s.select(100) == 0, "blocked source");
      check(key.unblock(loop) == key, "unblock");
      emit(tx, 34);
      selected(s, rx, 34, tx.getLocalAddress());
      key.drop();
      key.drop();
      check(!key.isValid(), "dropped");
      expect(IllegalStateException.class, () -> key.block(loop));
      emit(tx, 35);
      check(s.select(100) == 0, "no delivery after drop");
      var shared = rx.join(group, device);
      expect(SocketException.class, () -> rx.socket().joinGroup(endpoint, device));
      rx.socket().leaveGroup(endpoint, device);
      check(!shared.isValid(), "socket leave invalidates channel key");
      rx.socket().joinGroup(endpoint, device);
      check(rx.join(group, device).isValid(), "socket join shares channel key");
      rx.socket().leaveGroup(endpoint, device);
      var source = rx.join(group, device, loop);
      check(source.isValid() && loop.equals(source.sourceAddress()) && source == rx.join(group, device, loop),
          "source-specific membership");
      expect(IllegalStateException.class, () -> source.block(loop));
      tx.configureBlocking(false);
      emit(tx, 36);
      if (unreachable) {
        noRoute(() -> tx.connect(endpoint));
        check(!tx.isConnected(), "failed channel connect retained");
      }
      selected(s, rx, 36, tx.getLocalAddress());
      rx.close();
      check(!source.isValid(), "close releases memberships");
    }
    System.out.println("membership | source filter | drop | rejoin | close");
  }

  static void host(int peer) throws Exception {
    try (var rx = receiver(); var tx = sender()) {
      tx.send(packet(113));
      receive(rx, 113, tx.getLocalPort());
      var reply = new DatagramPacket(new byte[4], 4);
      rx.receive(reply);
      check(reply.getAddress().equals(loop) && reply.getPort() == peer && reply.getLength() == 2
          && reply.getData()[0] == 122 && reply.getData()[1] == 123, "real multicast response");
    }
    System.out.println("host multicast | independent sender");
  }

  static void denied(InetAddress deniedGroup) throws Exception {
    try (var socket = sender(); var ch = DatagramChannel.open(family)) {
      var bad = new InetSocketAddress(deniedGroup, port);
      expect(SecurityException.class, () -> socket.joinGroup(bad, device));
      expect(SecurityException.class, () -> socket.send(new DatagramPacket(new byte[]{59}, 1, bad)));
      expect(SecurityException.class, () -> ch.join(deniedGroup, device));
      ch.configureBlocking(false);
      ch.setOption(IP_MULTICAST_IF, device).setOption(IP_MULTICAST_TTL, 0);
      var bytes = ByteBuffer.wrap(new byte[]{60});
      expect(SecurityException.class, () -> ch.send(bytes, bad));
      expect(SecurityException.class, () -> ch.send(bytes, new InetSocketAddress(group, port == 65535 ? port - 1 : port + 1)));
      check(bytes.position() == 0, "denied send retained");
    }
  }

  public static void main(String... args) throws Exception {
    String mode = args[0];
    port = Integer.parseInt(args[1]);
    ipv6 = args.length == 4 && args[3].equals("ipv6");
    family = ipv6 ? StandardProtocolFamily.INET6 : StandardProtocolFamily.INET;
    hostTransport = mode.equals("host") || mode.equals("node");
    byte[] local = ipv6 ? new byte[16] : new byte[]{127, 0, 0, 1};
    local[local.length - 1] = 1;
    loop = InetAddress.getByAddress(local);
    device = NetworkInterface.getByInetAddress(loop);
    group = group(ipv6 ? 0x42 : 42);
    wrong = group(ipv6 ? 0x43 : 43);
    if (ipv6) check(group.isMCNodeLocal() && ((Inet6Address) group).getScopeId() == device.getIndex(),
        "IPv6 interface-local group");
    endpoint = new InetSocketAddress(group, port);
    System.setProperty("doppio.udp.loopback", (ipv6 ? "multicast:[ff11::173:43%lo]:" : "multicast:239.255.173.43:") + port);
    if (mode.equals("disabled")) {
      expect(SocketException.class, UdpMulticastProbe::sender);
      expect(SocketException.class, DatagramChannel::open);
      System.out.println("UDP disabled");
      return;
    }
    check(device != null && device.isLoopback(), "loopback interface");
    if (mode.equals("ungranted") || mode.equals("unicast")) {
      denied(group);
      System.out.println("multicast disabled");
      return;
    }
    // On Linux an independent membership can keep IPv6 traffic flowing to
    // a wildcard-bound JDK socket even after it drops its own key. Exercise
    // this transition without any other membership, then start the peer.
    if (mode.equals("native-membership")) {
      check(ipv6, "IPv6 membership check");
      classic();
      channels();
      check(!unreachable, "expected an IPv6 route");
      return;
    }
    if (mode.equals("native-peer")) {
      check(ipv6, "IPv6 peer check");
      host(Integer.parseInt(args[2]));
      return;
    }
    classic();
    channels();
    if (unreachable) System.out.println("host multicast | network unreachable");
    else if (hostTransport) host(Integer.parseInt(args[2]));
    if (mode.equals("node") || mode.equals("isolated")) {
      denied(wrong);
      if (ipv6) {
        denied(Inet6Address.getByAddress(null, group.getAddress(), device.getIndex() + 1));
        deniedCachedScope();
      }
    }
    if (mode.equals("node")) System.out.println("host grant immutable");
  }
}
