package classes.modern_test;

import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static java.net.StandardSocketOptions.*;
import static java.nio.channels.SelectionKey.*;

/** Paired native and guest checks for loopback channels and the default selector. */
public class UdpChannelProbe {
  private static final int WAIT = 5000;
  private static InetAddress loopback;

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

  static InetSocketAddress addr(int port) { return new InetSocketAddress(loopback, port); }

  static ByteBuffer data(int... values) {
    ByteBuffer b = ByteBuffer.allocate(values.length);
    for (int value : values) b.put((byte) value);
    return b.flip();
  }

  static DatagramChannel open() throws Exception { return DatagramChannel.open().bind(addr(0)); }

  static void lifecycle(int release) throws Exception {
    SelectorProvider provider = SelectorProvider.provider();
    expect(NullPointerException.class, () -> DatagramChannel.open(null));
    expect(UnsupportedOperationException.class, () -> DatagramChannel.open(StandardProtocolFamily.UNIX));
    try (var a = DatagramChannel.open(); var b = provider.openDatagramChannel(StandardProtocolFamily.INET)) {
      check(a.provider() == provider && b.provider() == provider && a.validOps() == (OP_READ | OP_WRITE), "provider");
      check(a.isBlocking() && a.isOpen() && !a.isConnected() && a.getLocalAddress() == null
          && a.getRemoteAddress() == null, "unbound");
      DatagramSocket view = a.socket();
      check(view == a.socket() && view.getChannel() == a && !view.isBound(), "socket");
      check(a.supportedOptions().containsAll(List.of(SO_RCVBUF, SO_SNDBUF, SO_REUSEADDR, SO_BROADCAST)), "options");
      check(a.setOption(SO_REUSEADDR, true) == a && view.getReuseAddress(), "shared reuse");
      check(!a.getOption(SO_BROADCAST) && !view.getBroadcast(), "channel defaults");
      view.setBroadcast(true);
      check(a.getOption(SO_BROADCAST), "shared broadcast");
      check(a.setOption(SO_RCVBUF, 0).getOption(SO_RCVBUF) > 0 && a.getOption(SO_SNDBUF) > 0, "buffers");
      expect(UnsupportedOperationException.class, () -> a.setOption(TCP_NODELAY, true));
      expect(IllegalArgumentException.class, () -> a.setOption(SO_RCVBUF, -1));
      expect(NotYetConnectedException.class, () -> a.write(data()));
      expect(NotYetConnectedException.class, () -> a.read(new ByteBuffer[0]));
      expect(NullPointerException.class, () -> a.read((ByteBuffer) null));
      expect(IndexOutOfBoundsException.class, () -> a.write(new ByteBuffer[0], 0, 2));
      expect(UnresolvedAddressException.class, () -> a.connect(InetSocketAddress.createUnresolved("noname", 42)));
      check(a.bind(addr(0)) == a && view.getLocalSocketAddress().equals(a.getLocalAddress()), "bind");
      expect(AlreadyBoundException.class, () -> a.bind(addr(0)));
      b.bind(addr(0));
      check(a.connect(b.getLocalAddress()) == a && view.isConnected()
          && view.getRemoteSocketAddress().equals(a.getRemoteAddress()), "connect");
      expect(AlreadyConnectedException.class, () -> a.connect(b.getLocalAddress()));
      expect(AlreadyConnectedException.class, () -> a.send(data(1), a.getLocalAddress()));
      check(a.disconnect() == a && !view.isConnected() && a.getRemoteAddress() == null, "disconnect");
      view.connect(b.getLocalAddress());
      check(a.isConnected() && a.getRemoteAddress().equals(b.getLocalAddress()), "shared connection");
      view.close();
      check(!a.isOpen() && view.isClosed() && !a.isConnected() && view.isConnected(), "closed view");
      expect(ClosedChannelException.class, a::getLocalAddress);
      Class<? extends ClosedChannelException> closed = release == 21 ?
          AsynchronousCloseException.class : ClosedChannelException.class;
      expect(closed, () -> a.receive(data(0)));
      expect(closed, () -> a.write(data(1)));
      check(a.disconnect() == a, "disconnect after close");
      b.close();
      check(b.socket().isClosed(), "closed channel");
    }
    System.out.println("provider | options | bind | connected state | close");
  }

  static void buffers() throws Exception {
    try (var a = open(); var b = DatagramChannel.open(StandardProtocolFamily.INET); var other = open()) {
      b.configureBlocking(false);
      ByteBuffer in = ByteBuffer.allocateDirect(6).position(1).limit(4);
      check(b.receive(in) == null && in.position() == 1 && b.socket().isBound(), "no data and auto-bind");
      var target = addr(b.socket().getLocalPort());
      expect(IllegalArgumentException.class, () -> b.receive(in.asReadOnlyBuffer()));
      expect(IllegalBlockingModeException.class, () -> b.socket().receive(new DatagramPacket(new byte[2], 2)));
      expect(IllegalBlockingModeException.class, () -> b.socket().send(new DatagramPacket(new byte[1], 1, target)));
      expect(NullPointerException.class, () -> a.send(data(1), null));
      expect(UnresolvedAddressException.class, () -> a.send(data(1), InetSocketAddress.createUnresolved("noname", 42)));
      expect(SocketException.class, () -> a.send(data(1), addr(0)));
      ByteBuffer over = ByteBuffer.allocate(65509).position(1);
      expect(SocketException.class, () -> a.send(over, target));
      check(over.position() == 1, "oversize retained");
      ByteBuffer out = data(12, -128, 2, 3, -1, 5, 33).position(1).limit(6).asReadOnlyBuffer();
      check(a.send(out, target) == 5 && out.position() == 6 && out.limit() == 6, "send range");
      check(a.getLocalAddress().equals(b.receive(in)) && in.position() == 4 && in.get(0) == 0
          && in.get(1) == -128 && in.get(3) == 3 && b.receive(in.clear()) == null, "source and truncation");
      check(a.send(data(), target) == 0 && b.receive(in) != null && in.position() == 0, "empty packet");
      a.connect(target);
      b.connect(a.getLocalAddress());
      check(b.read(in) == 0, "no packet");
      other.send(data(83), target);
      check(b.read(in) == 0 && in.position() == 0, "peer filter");
      expect(IllegalArgumentException.class, () -> b.read(in.asReadOnlyBuffer()));
      expect(IndexOutOfBoundsException.class, () -> b.read(new ByteBuffer[]{in}, -1, 1));
      ByteBuffer left = data(9, 9, 9).position(2), empty = data(), right = ByteBuffer.allocateDirect(4).position(1);
      right.put((byte) 20).put((byte) 21).put((byte) 22).position(1);
      ByteBuffer[] sources = {null, left, empty, right.asReadOnlyBuffer(), null};
      check(a.write(sources, 1, 3) == 4 && left.position() == 3 && sources[3].position() == 4, "gather");
      check(a.write(data(42, 43)) == 2, "second packet");
      ByteBuffer tail = data(-1, -1, -1).position(1);
      ByteBuffer[] destinations = {null, in.clear().limit(1), empty, tail, null};
      check(b.read(destinations, 1, 3) == 3 && in.position() == 1 && in.get(0) == 9
          && tail.position() == 3 && tail.get(0) == -1 && tail.get(1) == 20 && tail.get(2) == 21, "scatter");
      check(b.read(empty) == 0 && b.read(new ByteBuffer[0]) == 0
          && b.read(in.clear()) == 2 && in.get(0) == 42 && in.get(1) == 43, "empty reads");
      check(a.write(data(11, 22)) == 2 && b.receive(empty) != null && b.read(in) == 0, "empty receive");
      check(a.write(empty) == 0 && a.write(new ByteBuffer[0]) == 0 && b.receive(in) == null, "empty writes");
      b.disconnect();
      other.send(data(84), target);
      check(other.getLocalAddress().equals(b.receive(in.clear())) && in.get(0) == 84, "new peer");
    }
    System.out.println("positions | direct | read-only | empty | scatter | gather | filtering");
  }

  static void selectors() throws Exception {
    try (var s = Selector.open(); var first = open(); var second = open()) {
      check(s.provider() == first.provider() && s.isOpen(), "default selector");
      expect(IllegalBlockingModeException.class, () -> second.register(s, OP_READ));
      second.configureBlocking(false);
      expect(IllegalArgumentException.class, () -> second.register(s, OP_CONNECT));
      SelectionKey key = second.register(s, OP_READ, "client");
      check(s.keys().contains(key) && key.channel() == second && key.selector() == s
          && second.keyFor(s) == key && second.isRegistered() && "client".equals(key.attachment()), "key");
      expect(IllegalBlockingModeException.class, () -> second.configureBlocking(true));
      expect(UnsupportedOperationException.class, () -> s.keys().remove(key));
      expect(UnsupportedOperationException.class, () -> s.selectedKeys().add(key));
      expect(IllegalArgumentException.class, () -> s.select(-1));
      check(s.selectNow() == 0 && s.select(40) == 0, "idle selector");
      key.interestOps(OP_WRITE);
      check(s.selectNow() == 1 && key.isWritable() && !key.isReadable(), "writable");
      check(s.selectNow() == 0 && s.selectedKeys().remove(key), "remove selected");
      var observed = new AtomicReference<SelectionKey>();
      check(s.selectNow(observed::set) == 1 && observed.get() == key && s.selectedKeys().isEmpty(), "selection action");
      key.interestOps(OP_READ);
      first.send(data(), second.getLocalAddress());
      check(s.select(WAIT) == 1 && key.isReadable() && !key.isWritable(), "readable empty");
      check(s.selectNow() == 0 && s.selectedKeys().size() == 1, "same readiness");
      s.selectedKeys().clear();
      check(s.selectNow() == 1 && second.receive(data()) != null, "still readable");
      s.selectedKeys().clear();
      check(s.selectNow() == 0, "drained");
      check(s.wakeup() == s && s.select() == 0, "pending wakeup");
      var started = new CountDownLatch(1);
      var sender = new Thread(() -> {
        try {
          started.await();
          Thread.sleep(70);
          first.send(data(99), second.getLocalAddress());
        } catch (Exception error) {
          throw new AssertionError(error);
        }
      });
      sender.start();
      started.countDown();
      check(s.select(WAIT) == 1 && key.isReadable(), "delayed readiness");
      ByteBuffer dst = data(0);
      check(second.receive(dst) != null && dst.get(0) == 99, "delayed receive");
      sender.join();
      key.cancel();
      expect(CancelledKeyException.class, key::readyOps);
      check(s.selectNow() == 0 && s.keys().isEmpty() && s.selectedKeys().isEmpty()
          && !second.isRegistered(), "cancel and purge");
      SelectionKey another = second.register(s, OP_WRITE);
      s.close();
      check(!another.isValid() && !second.isRegistered() && second.isOpen(), "close selector");
      expect(ClosedSelectorException.class, s::selectNow);
      second.configureBlocking(true);
    }
    System.out.println("selector | readiness | wakeup | delayed delivery | cancellation");
  }


  static void selectorWaits() throws Exception {
    for (String event : List.of("wakeup", "interrupt", "close")) {
      try (var s = Selector.open()) {
        var started = new CountDownLatch(1);
        var result = new AtomicReference<String>();
        var poller = new Thread(() -> {
          started.countDown();
          try {
            int count = s.select();
            result.set(count + ":" + Thread.currentThread().isInterrupted());
          } catch (Exception failure) {
            result.set(failure.getClass().getSimpleName());
          }
        });
        poller.start();
        check(started.await(5, TimeUnit.SECONDS), "selector worker startup");
        Thread.sleep(80);
        if (event.equals("close")) s.close();
        else if (event.equals("wakeup")) s.wakeup();
        else poller.interrupt();
        poller.join(WAIT);
        check(!poller.isAlive() && ("0:" + event.equals("interrupt")).equals(result.get()),
            "selector " + event + " got " + result.get());
      }
    }
  }

  static void blocking() throws Exception {
    try (var a = open(); var b = open()) {
      b.socket().setSoTimeout(30);
      expect(SocketTimeoutException.class, () -> b.socket().receive(new DatagramPacket(new byte[2], 2)));
      var started = new CountDownLatch(1);
      var sender = new Thread(() -> {
        try {
          started.await();
          Thread.sleep(90);
          a.socket().send(new DatagramPacket(new byte[]{42}, 1, b.getLocalAddress()));
        } catch (Exception error) {
          throw new AssertionError(error);
        }
      });
      sender.start();
      ByteBuffer dst = data(0);
      started.countDown();
      check(b.receive(dst).equals(a.getLocalAddress()) && dst.get(0) == 42, "channel ignores view timeout");
      sender.join();
    }
    for (boolean interrupt : new boolean[]{false, true}) {
      try (var ch = open()) {
        var started = new CountDownLatch(1);
        var result = new AtomicReference<Throwable>();
        var reader = new Thread(() -> {
          started.countDown();
          try {
            ch.receive(data(1));
          } catch (Exception error) {
            result.set(error);
          }
        });
        reader.start();
        check(started.await(5, TimeUnit.SECONDS), "start blocked reader");
        Thread.sleep(80);
        if (interrupt) reader.interrupt();
        else ch.close();
        reader.join(WAIT);
        check(!reader.isAlive() && !ch.isOpen() && result.get() != null
            && result.get().getClass() == (interrupt ? ClosedByInterruptException.class : AsynchronousCloseException.class),
            "wake on " + (interrupt ? "interrupt" : "close") + " got " + result.get());
      }
    }
    System.out.println("blocking | socket timeout | asynchronous close | interrupt");
  }

  static void host(int port) throws Exception {
    try (var ch = open(); var s = Selector.open()) {
      var peer = addr(port);
      ch.configureBlocking(false);
      var key = ch.register(s, OP_READ);
      ByteBuffer input = data(9, -1, -128, 0, 1, 127, 8).position(1).limit(6);
      check(ch.send(input, peer) == 5 && input.position() == 6, "host send");
      check(s.select(WAIT) == 1 && key.isReadable(), "host readiness");
      s.selectedKeys().clear();
      ByteBuffer reply = ByteBuffer.allocateDirect(16).position(2);
      check(peer.equals(ch.receive(reply)) && reply.position() == 7
          && reply.flip().position(2).equals(input.position(1)), "host bytes");
      check(ch.send(data(), peer) == 0 && s.select(WAIT) == 1, "empty readiness");
      s.selectedKeys().clear();
      check(peer.equals(ch.receive(reply.clear())) && reply.position() == 0, "host empty");
      ch.connect(peer);
      check(ch.write(new ByteBuffer[]{data(41), data(42, 43)}) == 3 && s.select(WAIT) == 1, "host gather");
      s.selectedKeys().clear();
      check(ch.read(reply) == 3 && reply.flip().equals(data(41, 42, 43)), "host connected");
      ch.disconnect();
      key.cancel();
      s.selectNow();
      ch.configureBlocking(true);
      check(ch.send(data(44), peer) == 1 && peer.equals(ch.receive(reply.clear()))
          && reply.flip().equals(data(44)), "host disconnected");
    }
    System.out.println("host binary | empty | connected | disconnected");
  }

  public static void main(String... args) throws Exception {
    loopback = InetAddress.getByAddress(new byte[]{127, 0, 0, 1});
    String mode = args[0];
    int blocked = Integer.parseInt(args[2]);
    System.setProperty("doppio.udp.loopback", "127.0.0.1:" + blocked);
    if (mode.equals("disabled")) {
      expect(SocketException.class, DatagramChannel::open);
      System.setProperty("doppio.udp.loopback", "isolated");
      expect(SocketException.class, () -> SelectorProvider.provider().openDatagramChannel());
      System.out.println("UDP disabled");
      return;
    }
    lifecycle(Integer.parseInt(args[3]));
    buffers();
    selectors();
    selectorWaits();
    blocking();
    if (mode.equals("host") || mode.equals("node")) host(Integer.parseInt(args[1]));
    try (var ch = open()) {
      ch.configureBlocking(false);
      if (mode.equals("node")) {
        ByteBuffer source = data(1, 2, 3).position(1);
        expect(SecurityException.class, () -> ch.send(source, addr(blocked)));
        check(source.position() == 1, "denied send retained");
        expect(SecurityException.class, () -> ch.connect(addr(blocked)));
        check(!ch.isConnected(), "denied connect");
        System.out.println("host grant immutable");
      }
      if (mode.equals("isolated")) ch.send(data(3), addr(blocked));
    }
  }
}
