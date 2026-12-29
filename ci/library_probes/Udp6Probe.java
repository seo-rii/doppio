package classes.modern_test;

import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.util.Arrays;
import static java.nio.channels.SelectionKey.OP_READ;

public class Udp6Probe {
  private static final int WAIT = 5000;
  private static InetAddress local;
  private static InetAddress ipv4;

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

  static InetSocketAddress addr(int port) { return new InetSocketAddress(local, port); }

  static DatagramSocket open() throws Exception {
    DatagramSocket socket = new DatagramSocket(addr(0));
    socket.setSoTimeout(WAIT);
    return socket;
  }

  static DatagramPacket packet(SocketAddress address, int... data) {
    byte[] bytes = new byte[data.length];
    for (int i = 0; i < data.length; i++) bytes[i] = (byte) data[i];
    return new DatagramPacket(bytes, bytes.length, address);
  }

  static void sockets() throws Exception {
    try (var tx = open(); var rx = open()) {
      check(tx.getLocalAddress().equals(local) && rx.getLocalAddress() instanceof Inet6Address, "IPv6 bind");
      var target = rx.getLocalSocketAddress();
      var incoming = new DatagramPacket(new byte[5], 1, 3);
      tx.send(packet(target, -1, 0, -128, 99));
      rx.receive(incoming);
      check(tx.getLocalSocketAddress().equals(incoming.getSocketAddress())
          && Arrays.equals(incoming.getData(), new byte[]{0, -1, 0, -128, 0}), "IPv6 origin and truncation");
      tx.connect(target);
      rx.connect(tx.getLocalSocketAddress());
      check(tx.getRemoteSocketAddress().equals(target) && rx.isConnected(), "connected");
      tx.send(new DatagramPacket(new byte[0], 0));
      rx.setSoTimeout(60);
      expect(SocketTimeoutException.class, () -> rx.receive(incoming));
      rx.setSoTimeout(WAIT);
      tx.send(packet(target, 33));
      rx.receive(incoming);
      check(incoming.getLength() == 1 && incoming.getData()[1] == 33, "connected send");
      rx.send(packet(tx.getLocalSocketAddress(), 17));
      tx.receive(incoming);
      check(incoming.getData()[1] == 17 && target.equals(incoming.getSocketAddress()), "two-way");
      rx.disconnect();
      tx.disconnect();
      check(!rx.isConnected() && rx.getLocalSocketAddress().equals(target), "disconnect");
      rx.setSoTimeout(40);
      expect(SocketTimeoutException.class, () -> rx.receive(incoming));
      byte[] large = new byte[65527];
      large[65526] = 93;
      tx.send(new DatagramPacket(large, large.length, target));
      rx.setSoTimeout(WAIT);
      DatagramPacket maximum = new DatagramPacket(new byte[large.length], large.length);
      rx.receive(maximum);
      check(maximum.getLength() == 65527 && maximum.getData()[65526] == 93, "IPv6 maximum");
      expect(SocketException.class, () -> tx.send(new DatagramPacket(new byte[65528], 65528, target)));
    }
    System.out.println("IPv6 bind | maximum | send | receive | timeout | disconnect");
  }

  static void channels() throws Exception {
    try (var rx = DatagramChannel.open(StandardProtocolFamily.INET6);
         var tx = DatagramChannel.open(); var s = Selector.open(); var classic = open()) {
      rx.bind(null);
      check(rx.socket().getLocalAddress() instanceof Inet6Address, "IPv6 wildcard");
      rx.configureBlocking(false);
      var key = rx.register(s, OP_READ);
      var target = addr(rx.socket().getLocalPort());
      tx.connect(target);
      check(tx.socket().getLocalAddress().equals(local) && target.equals(tx.getRemoteAddress()), "auto-bind");
      rx.connect(tx.getLocalAddress());
      ByteBuffer data = ByteBuffer.allocateDirect(3).put((byte) -1).put((byte) 0).put((byte) -128).flip();
      check(tx.write(data) == 3 && s.select(WAIT) == 1 && key.isReadable(), "IPv6 readiness");
      s.selectedKeys().clear();
      check(rx.read(data.clear()) == 3 && data.get(0) == -1 && data.get(2) == -128, "IPv6 read");
      rx.disconnect();
      tx.disconnect();
      classic.send(packet(target, 41, 42));
      check(s.select(WAIT) == 1 && classic.getLocalSocketAddress().equals(rx.receive(data.clear())), "classic sender");
      check(rx.send(data.flip(), classic.getLocalSocketAddress()) == 2, "NIO reply");
      DatagramPacket reply = new DatagramPacket(new byte[10], 10);
      classic.receive(reply);
      check(reply.getLength() == 2 && reply.getData()[0] == 41 && reply.getData()[1] == 42
          && target.equals(reply.getSocketAddress()), "classic reply");
      check(rx.receive(data.clear()) == null, "drained");
    }
    System.out.println("INET6 | selector | direct buffer | channel and socket");
  }

  // The explicit host IPv6 grant is IPv6-only. Check Linux dual-stack
  // wildcard behavior against the isolated VM with both families enabled.
  static void dualStack() throws Exception {
    var device = NetworkInterface.getByInetAddress(local);
    Inet6Address binding = device.inetAddresses().filter(ip -> ip.equals(local))
        .map(ip -> (Inet6Address) ip).findFirst().orElseThrow();
    check(binding.getScopeId() == device.getIndex() && device.equals(binding.getScopedInterface()), "scope");
    try (var channel = DatagramChannel.open(StandardProtocolFamily.INET6).bind(null);
         var sender = new DatagramSocket(new InetSocketAddress(ipv4, 0));
         var v6 = open(); var selector = Selector.open()) {
      channel.configureBlocking(false);
      channel.register(selector, OP_READ);
      sender.setSoTimeout(WAIT);
      int port = channel.socket().getLocalPort();
      var target = new InetSocketAddress(ipv4, port);
      sender.send(packet(target, 21, 22));
      check(selector.select(WAIT) == 1, "IPv4 readiness on dual-stack wildcard");
      selector.selectedKeys().clear();
      var data = ByteBuffer.allocate(4);
      check(sender.getLocalSocketAddress().equals(channel.receive(data)) && data.position() == 2, "IPv4 source");
      check(channel.send(data.flip(), sender.getLocalSocketAddress()) == 2, "IPv4 reply from dual-stack socket");
      var reply = new DatagramPacket(new byte[2], 2);
      sender.receive(reply);
      check(reply.getData()[0] == 21 && reply.getData()[1] == 22 && target.equals(reply.getSocketAddress()), "IPv4 reply");
      v6.send(packet(addr(port), 23));
      check(selector.select(WAIT) == 1 && v6.getLocalSocketAddress().equals(channel.receive(data.clear()))
          && data.get(0) == 23, "IPv6 following IPv4 on one endpoint");
    }
  }

  static void host(int port) throws Exception {
    var peer = addr(port);
    try (var socket = open(); var channel = DatagramChannel.open(StandardProtocolFamily.INET6);
         var selector = Selector.open()) {
      var reply = new DatagramPacket(new byte[7], 1, 5);
      socket.send(packet(peer, -1, -128, 0, 1, 127));
      socket.receive(reply);
      check(peer.equals(reply.getSocketAddress()) && reply.getLength() == 5
          && Arrays.equals(reply.getData(), new byte[]{0, -1, -128, 0, 1, 127, 0}), "host source");
      socket.send(packet(peer));
      socket.receive(reply);
      check(reply.getLength() == 0 && reply.getAddress().equals(local), "host empty");
      channel.configureBlocking(false);
      channel.register(selector, OP_READ);
      channel.connect(peer);
      ByteBuffer data = ByteBuffer.wrap(new byte[]{41, 42, 43});
      check(channel.write(data) == 3 && selector.select(WAIT) == 1 && channel.read(data.clear()) == 3
          && data.get(2) == 43, "host connected");
      selector.selectedKeys().clear();
      channel.disconnect();
      check(channel.send(ByteBuffer.wrap(new byte[]{44}), peer) == 1 && selector.select(WAIT) == 1
          && peer.equals(channel.receive(data.clear())) && data.get(0) == 44, "host disconnected");
    }
    System.out.println("host binary | empty | connected | disconnected");
  }

  public static void main(String... args) throws Exception {
    byte[] bytes = new byte[16];
    bytes[15] = 1;
    local = InetAddress.getByAddress(bytes);
    ipv4 = InetAddress.getByAddress(new byte[]{127, 0, 0, 1});
    int port = Integer.parseInt(args[1]), blocked = Integer.parseInt(args[2]);
    String mode = args[0];
    System.setProperty("doppio.udp.loopback", "[::1]:" + blocked);
    if (mode.equals("disabled")) {
      expect(SocketException.class, Udp6Probe::open);
      expect(SocketException.class, () -> DatagramChannel.open(StandardProtocolFamily.INET6));
      System.out.println("UDP disabled");
      return;
    }
    sockets();
    channels();
    if (mode.equals("host") || mode.equals("isolated")) dualStack();
    if (mode.equals("host") || mode.equals("node")) host(port);
    if (mode.equals("node")) {
      try (var socket = open()) {
        expect(SecurityException.class, () -> socket.connect(addr(blocked)));
        expect(SecurityException.class, () -> socket.send(packet(addr(blocked), 1)));
        expect(SecurityException.class, () -> socket.send(packet(new InetSocketAddress(ipv4, port), 2)));
        expect(SecurityException.class, () -> new DatagramSocket(new InetSocketAddress(ipv4, 0)));
      }
      System.out.println("host grant immutable");
    }
    if (mode.equals("isolated")) {
      try (var socket = open(); var other = new DatagramSocket(new InetSocketAddress(ipv4, socket.getLocalPort()))) {
        check(socket.getLocalPort() == other.getLocalPort(), "separate IPv4 and IPv6 binds");
        socket.send(packet(addr(blocked), 4));
      }
    }
  }
}
