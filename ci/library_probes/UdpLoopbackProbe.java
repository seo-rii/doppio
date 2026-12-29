package classes.modern_test;

import java.io.UncheckedIOException;
import java.net.*;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static java.net.StandardSocketOptions.*;

/** The same class files run on the reference JDK and both VM hosts. */
public class UdpLoopbackProbe {
  private static final int WAIT = 5000;
  private static InetAddress loopback;
  private static int blocked;

  interface Action { void run() throws Exception; }

  static void check(boolean value, String name) {
    if (!value) throw new AssertionError(name);
  }

  static void expect(Class<? extends Throwable> type, Action action) throws Exception {
    try {
      action.run();
      throw new AssertionError("Missing " + type.getName());
    } catch (Exception failure) {
      if (failure.getClass() != type) throw failure;
    }
  }

  static DatagramSocket open() throws Exception {
    DatagramSocket socket = new DatagramSocket(new InetSocketAddress(loopback, 0));
    socket.setSoTimeout(WAIT);
    return socket;
  }

  static DatagramPacket packet(int port, int... data) {
    byte[] bytes = new byte[data.length];
    for (int index = 0; index < data.length; index++) bytes[index] = (byte) data[index];
    return new DatagramPacket(bytes, bytes.length, loopback, port);
  }

  static void options() throws Exception {
    try (var socket = new DatagramSocket((SocketAddress) null)) {
      check(!socket.isBound() && !socket.isConnected() && socket.getRemoteSocketAddress() == null, "new socket");
      check(socket.getLocalPort() == 0 && socket.getLocalSocketAddress() == null
          && socket.getLocalAddress().isAnyLocalAddress(), "unbound");
      check(!socket.getReuseAddress() && socket.getBroadcast() && socket.getSoTimeout() == 0, "defaults");
      check(socket.supportedOptions().containsAll(List.of(SO_RCVBUF, SO_SNDBUF, SO_REUSEADDR, SO_BROADCAST)), "options");
      expect(UnsupportedOperationException.class, () -> socket.setOption(TCP_NODELAY, true));
      expect(IllegalArgumentException.class, () -> socket.setOption(SO_SNDBUF, -1));
      expect(IllegalArgumentException.class, () -> socket.setSoTimeout(-1));
      expect(IllegalArgumentException.class, () -> socket.setReceiveBufferSize(0));
      expect(IllegalArgumentException.class, () -> socket.setSendBufferSize(0));
      check(socket.setOption(SO_BROADCAST, false) == socket && !socket.getBroadcast(), "typed broadcast");
      socket.setBroadcast(true);
      socket.setOption(SO_REUSEADDR, true);
      socket.setSendBufferSize(8192);
      socket.setOption(SO_RCVBUF, 8192);
      socket.bind(new InetSocketAddress(loopback, 0));
      check(socket.getOption(SO_BROADCAST) && socket.getReuseAddress(), "legacy options");
      check(socket.getOption(SO_SNDBUF) > 0 && socket.getReceiveBufferSize() > 0, "buffers");
      check(socket.isBound() && socket.getLocalPort() > 0 && socket.getLocalAddress().equals(loopback), "bind");
      expect(SocketException.class, () -> socket.bind(null));
      try (var other = new DatagramSocket((SocketAddress) null)) {
        other.setReuseAddress(true);
        other.bind(socket.getLocalSocketAddress());
        check(other.getLocalPort() == socket.getLocalPort(), "shared port");
      }
    }
    try (var first = open(); var second = new DatagramSocket((SocketAddress) null)) {
      expect(BindException.class, () -> second.bind(first.getLocalSocketAddress()));
      check(!second.isBound() && !second.isClosed(), "failed bind");
      second.bind(new InetSocketAddress(loopback, 0));
      check(first.getLocalPort() != second.getLocalPort(), "retry bind");
    }
    System.out.println("bind | retry | reuse | typed and legacy options");
  }

  static void boundaries() throws Exception {
    try (var tx = open(); var rx = open()) {
      expect(IllegalArgumentException.class, () -> new DatagramPacket(new byte[2], 1, 2));
      expect(IllegalArgumentException.class, () -> new DatagramPacket(new byte[2], -1, 1));
      expect(IllegalArgumentException.class, () -> tx.send(new DatagramPacket(new byte[1], 1)));
      expect(SocketException.class, () -> tx.send(packet(0, 4)));
      expect(SocketException.class, () -> tx.connect(new InetSocketAddress(loopback, 0)));
      expect(UncheckedIOException.class, () -> tx.connect(loopback, 0));
      expect(SocketException.class, () -> tx.send(new DatagramPacket(new byte[65508], 65508, rx.getLocalSocketAddress())));
      byte[] limit = new byte[65507];
      limit[0] = -127;
      limit[limit.length - 1] = 100;
      tx.send(new DatagramPacket(limit, limit.length, rx.getLocalSocketAddress()));
      var maximum = new DatagramPacket(new byte[limit.length], limit.length);
      rx.receive(maximum);
      check(maximum.getLength() == limit.length && maximum.getData()[0] == -127
          && maximum.getData()[limit.length - 1] == 100, "maximum IPv4 packet");
      byte[] data = {11, 11, 11, 11, 11, 11};
      var packet = new DatagramPacket(data, 1, 4);
      tx.send(packet(rx.getLocalPort(), -1));
      tx.send(packet(rx.getLocalPort(), 23, 42, -128, 127, 99));
      rx.receive(packet);
      check(packet.getLength() == 1 && packet.getOffset() == 1 && data[1] == -1, "short packet");
      check(packet.getPort() == tx.getLocalPort() && packet.getAddress().equals(loopback), "source");
      rx.receive(packet);
      check(packet.getLength() == 4 && Arrays.equals(data, new byte[]{11, 23, 42, -128, 127, 11}), "truncated packet");
      packet.setLength(2);
      tx.send(packet(rx.getLocalPort(), 1, 2, 3, 4));
      rx.receive(packet);
      check(packet.getLength() == 2 && data[3] == -128, "setLength");
      tx.send(packet(rx.getLocalPort()));
      rx.receive(packet);
      check(packet.getLength() == 0 && packet.getPort() == tx.getLocalPort(), "empty packet");
      tx.send(packet(rx.getLocalPort(), 50));
      rx.receive(packet);
      check(packet.getLength() == 1 && data[1] == 50, "reuse after empty");
      rx.setSoTimeout(50);
      expect(SocketTimeoutException.class, () -> rx.receive(packet));
      check(rx.getSoTimeout() == 50, "timeout option");
      rx.setSoTimeout(WAIT);
      tx.send(packet(rx.getLocalPort(), 51));
      rx.receive(packet);
      check(data[1] == 51, "receive after timeout");
    }
    System.out.println("range | truncation | empty | reuse | timeout");
  }

  static void connections() throws Exception {
    try (var rx = open(); var other = open(); var tx = new DatagramSocket((SocketAddress) null)) {
      tx.connect(loopback, rx.getLocalPort());
      int port = tx.getLocalPort();
      check(tx.isConnected() && tx.isBound() && tx.getLocalAddress().equals(loopback), "automatic bind");
      check(tx.getRemoteSocketAddress().equals(rx.getLocalSocketAddress()), "remote");
      rx.connect(new InetSocketAddress(loopback, port));
      expect(IllegalArgumentException.class, () -> tx.send(packet(other.getLocalPort(), 91)));
      other.send(packet(rx.getLocalPort(), 92));
      var outgoing = new DatagramPacket(new byte[]{-128, 127, 0}, 3);
      tx.send(outgoing);
      check(outgoing.getPort() == rx.getLocalPort() && outgoing.getAddress().equals(loopback), "automatic destination");
      var incoming = new DatagramPacket(new byte[4], 4);
      rx.receive(incoming);
      check(incoming.getPort() == port && incoming.getLength() == 3 && incoming.getData()[0] == -128, "peer filtering");
      rx.disconnect();
      tx.disconnect();
      check(!tx.isConnected() && tx.getRemoteSocketAddress() == null && tx.getLocalPort() == port, "disconnect");
      other.send(packet(rx.getLocalPort(), 93));
      rx.receive(incoming);
      check(incoming.getPort() == other.getLocalPort() && incoming.getData()[0] == 93, "new peer");
      tx.connect(rx.getLocalSocketAddress());
      tx.close();
      tx.close();
      check(tx.isClosed() && tx.isBound() && tx.isConnected() && tx.getLocalPort() == -1
          && tx.getLocalAddress() == null && tx.getRemoteSocketAddress() != null, "closed state");
      expect(SocketException.class, () -> tx.send(outgoing));
      expect(SocketException.class, () -> tx.receive(incoming));
      expect(SocketException.class, tx::getBroadcast);
    }
    System.out.println("connect | filter | reconnect | closed state");
  }

  static void wakeOnClose() throws Exception {
    try (var socket = open()) {
      var started = new CountDownLatch(1);
      var stopped = new CountDownLatch(1);
      var result = new AtomicReference<Throwable>();
      var reader = new Thread(() -> {
        started.countDown();
        try {
          socket.receive(new DatagramPacket(new byte[10], 10));
        } catch (Exception error) {
          result.set(error);
        } finally {
          stopped.countDown();
        }
      });
      reader.start();
      check(started.await(5, TimeUnit.SECONDS), "reader startup");
      Thread.sleep(60);
      socket.close();
      check(stopped.await(3, TimeUnit.SECONDS) && result.get() != null
          && result.get().getClass() == SocketException.class, "close must unblock receive");
      reader.join();
    }
    System.out.println("close wakes blocked receive");
  }

  static void host(int port) throws Exception {
    try (var socket = new DatagramSocket((SocketAddress) null)) {
      // The granted peer already owns this exact host endpoint.
      expect(BindException.class, () -> socket.bind(new InetSocketAddress(loopback, port)));
      check(!socket.isBound() && !socket.isClosed(), "failed host bind");
      socket.bind(new InetSocketAddress(loopback, 0));
      socket.setSoTimeout(WAIT);
      byte[] input = {9, -1, -128, 0, 1, 127, 8};
      var reply = new DatagramPacket(new byte[16], 2, 8);
      socket.send(new DatagramPacket(input, 1, 5, loopback, port));
      socket.receive(reply);
      check(reply.getAddress().equals(loopback) && reply.getPort() == port && reply.getLength() == 5, "external peer");
      check(Arrays.equals(Arrays.copyOfRange(reply.getData(), 2, 7), Arrays.copyOfRange(input, 1, 6)), "external bytes");
      socket.send(packet(port));
      socket.receive(reply);
      check(reply.getLength() == 0, "external empty");
      socket.connect(loopback, port);
      socket.send(new DatagramPacket(new byte[]{41, 42, 43}, 3));
      socket.receive(reply);
      check(reply.getLength() == 3 && reply.getData()[4] == 43, "external connected");
      socket.disconnect();
      socket.send(packet(port, 44));
      socket.receive(reply);
      check(reply.getLength() == 1 && reply.getData()[2] == 44, "external disconnected");
    }
    System.out.println("host binary | empty | connected | disconnected");
  }

  static void denyOtherPeer() throws Exception {
    try (var socket = open()) {
      expect(SecurityException.class, () -> socket.connect(new InetSocketAddress(loopback, blocked)));
      check(!socket.isConnected(), "denied peer");
      expect(SecurityException.class, () -> socket.send(packet(blocked, 1)));
      expect(SecurityException.class, () -> new DatagramSocket(new InetSocketAddress(loopback, blocked)));
    }
    System.out.println("host grant immutable");
  }

  public static void main(String... args) throws Exception {
    loopback = InetAddress.getByAddress(new byte[]{127, 0, 0, 1});
    String mode = args[0];
    blocked = Integer.parseInt(args[2]);
    System.setProperty("doppio.udp.loopback", "127.0.0.1:" + blocked);
    if (mode.equals("disabled")) {
      expect(SocketException.class, () -> new DatagramSocket((SocketAddress) null));
      System.setProperty("doppio.udp.loopback", "isolated");
      expect(SocketException.class, DatagramSocket::new);
      System.out.println("UDP disabled");
      return;
    }
    options();
    boundaries();
    connections();
    wakeOnClose();
    if (mode.equals("host") || mode.equals("node")) host(Integer.parseInt(args[1]));
    if (mode.equals("node")) denyOtherPeer();
    if (mode.equals("isolated")) {
      try (var socket = open()) { socket.send(packet(blocked, 2)); }
    }
    // Leave one idle bound socket to exercise VM-wide shutdown.
    open();
  }
}
