package classes.modern_test;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.*;
import java.util.concurrent.*;

public final class TcpChannelProbe {
  private static InetSocketAddress endpoint;
  private static boolean guest;
  private static StandardProtocolFamily family;

  private static void check(boolean condition, String why) {
    if (!condition) throw new AssertionError(why);
  }
  interface Action { void run() throws Exception; }
  private static void expect(Class<? extends Throwable> expected, Action action) throws Exception {
    try { action.run(); throw new AssertionError("Expected " + expected); }
    catch (Exception failure) { if (!expected.isInstance(failure)) throw failure; }
  }

  private static void selected(Selector selector, SelectionKey key, int mask) throws IOException {
    check(selector.select(8000) > 0,"selector timeout for " + mask);
    check(selector.selectedKeys().remove(key) && (key.readyOps() & mask) == mask,"wrong selection");
  }

  private static void nonblocking(ServerSocketChannel server) throws Exception {
    try (Selector selector = Selector.open(); SocketChannel client = SocketChannel.open(family)) {
      server.configureBlocking(false);
      SelectionKey listener = server.register(selector,SelectionKey.OP_ACCEPT,"listener");
      check(server.accept() == null && selector.selectNow() == 0,"accept before connection");
      expect(IllegalBlockingModeException.class,() -> server.socket().accept());
      expect(IllegalBlockingModeException.class,() -> server.configureBlocking(true));
      if (guest) {
        expect(UnsupportedOperationException.class,() -> client.setOption(StandardSocketOptions.TCP_NODELAY,true));
      } else {
        check(client.setOption(StandardSocketOptions.TCP_NODELAY,true) == client,"set option");
      }
      client.configureBlocking(false);
      check(client.getLocalAddress() == null && client.getRemoteAddress() == null,"unconnected address");
      expect(NotYetConnectedException.class,() -> client.read(ByteBuffer.allocate(1)));
      expect(NoConnectionPendingException.class,client::finishConnect);
      SelectionKey outbound = client.register(selector,SelectionKey.OP_CONNECT);
      boolean connected = client.connect(endpoint);
      if (!connected) {
        check(client.isConnectionPending(),"no connection pending");
        expect(ConnectionPendingException.class,() -> client.connect(endpoint));
      }
      SocketChannel incoming = null;
      for (int i=0; (!connected || incoming == null) && i<5; i++) {
        check(selector.select(8000) > 0,"no connect or accept");
        Iterator<SelectionKey> iterator = selector.selectedKeys().iterator();
        while (iterator.hasNext()) {
          SelectionKey key = iterator.next();
          iterator.remove();
          if (key == listener && key.isAcceptable()) {
            check(key.attachment().equals("listener"),"attachment");
            incoming = server.accept();
            check(incoming != null && incoming.isBlocking(),"accepted mode");
            listener.cancel();
          } else if (key == outbound && key.isConnectable()) {
            connected = client.finishConnect();
          } else throw new AssertionError("wrong connect key");
        }
      }
      check(incoming != null && connected && client.isConnected() && !client.isConnectionPending(),"finished connect");
      check(client.finishConnect() && !listener.isValid(),"connect or cancel state");
      expect(AlreadyConnectedException.class,() -> client.connect(endpoint));
      try (SocketChannel peer = incoming) {
        check(peer.socket().getChannel() == peer && peer.socket().isConnected(),"accepted view");
        check(client.getRemoteAddress().equals(endpoint) && peer.getLocalAddress().equals(endpoint),"addresses");
        check(peer.getRemoteAddress().equals(client.getLocalAddress()),"ephemeral client address");
        if (!guest) {
          check(client.getOption(StandardSocketOptions.TCP_NODELAY) && client.socket().getTcpNoDelay(),"no delay");
          client.socket().setTcpNoDelay(false);
          check(!client.getOption(StandardSocketOptions.TCP_NODELAY),"view option");
          peer.socket().setKeepAlive(true);
          check(peer.getOption(StandardSocketOptions.SO_KEEPALIVE),"accepted option");
        }
        peer.configureBlocking(false);
        SelectionKey inbound = peer.register(selector,SelectionKey.OP_READ);
        check(peer.read(ByteBuffer.allocate(1)) == 0,"read before data");
        expect(IllegalBlockingModeException.class,() -> peer.socket().getInputStream().read());
        expect(IllegalBlockingModeException.class,() -> client.socket().getOutputStream().write(1));
        outbound.interestOps(SelectionKey.OP_WRITE);
        selected(selector,outbound,SelectionKey.OP_WRITE);
        outbound.interestOps(0);
        check(selector.selectNow() == 0 && !selector.keys().contains(listener),"stale selection");
        System.out.println("selector=accept,connect,write,cancel,nonblocking");

        byte[] sample = {33,0,1,-1,-128,127,42,99};
        ByteBuffer first = ByteBuffer.wrap(sample,1,3).asReadOnlyBuffer();
        ByteBuffer second = ByteBuffer.allocateDirect(3);
        second.put(sample,4,3).flip();
        ByteBuffer[] parts = {null,first,second,null};
        check(client.write(parts,1,2) == 6 && first.position() == 4 && second.position() == 3,"gather");
        selected(selector,inbound,SelectionKey.OP_READ);
        ByteBuffer start = ByteBuffer.allocateDirect(2);
        byte[] tail = {11,0,0,0,0,22};
        ByteBuffer finish = ByteBuffer.wrap(tail,1,4);
        ByteBuffer[] output = {null,start,finish,null};
        while (finish.hasRemaining()) {
          long n = peer.read(output,1,2);
          check(n >= 0,"premature EOF");
          if (n == 0) selected(selector,inbound,SelectionKey.OP_READ);
        }
        check(start.position() == 2 && start.get(0) == 0 && start.get(1) == 1,"scatter prefix");
        check(Arrays.equals(tail,new byte[]{11,-1,-128,127,42,22}),"scatter tail");
        check(client.shutdownOutput() == client && client.socket().isOutputShutdown(),"half close");
        expect(ClosedChannelException.class,() -> client.write(ByteBuffer.allocate(1)));
        selected(selector,inbound,SelectionKey.OP_READ);
        check(peer.read(start.clear()) == -1 && peer.read(start) == -1,"repeated EOF");
        check(peer.write(ByteBuffer.wrap(new byte[]{54})) == 1,"half-close response");
        peer.shutdownOutput();
        inbound.cancel();
        outbound.interestOps(SelectionKey.OP_READ);
        selected(selector,outbound,SelectionKey.OP_READ);
        check(client.read(start.clear()) == 1 && start.get(0) == 54,"return data");
        selected(selector,outbound,SelectionKey.OP_READ);
        check(client.read(start) == -1,"response EOF");
        System.out.println("buffers=gather,scatter,direct,half-close,EOF");
      }
    }
    server.configureBlocking(true);
  }

  private static void adapters(ServerSocketChannel server) throws Exception {
    server.socket().setSoTimeout(40);
    expect(SocketTimeoutException.class,() -> server.socket().accept());
    server.socket().setSoTimeout(10000);
    try (Socket regular = new Socket()) {
      regular.connect(endpoint);
      try (Socket accepted = server.socket().accept()) {
        SocketChannel peer = accepted.getChannel();
        check(peer != null && peer.socket() == accepted && peer.isConnected(),"socket accept view");
        regular.getOutputStream().write(73);
        ByteBuffer byte1 = ByteBuffer.allocate(1);
        check(peer.read(byte1) == 1 && byte1.get(0) == 73,"classic to channel");
        check(peer.write(byte1.flip()) == 1 && regular.getInputStream().read() == 73,"channel to classic");
        accepted.close();
        check(!peer.isOpen(),"socket closes channel");
      }
    }
    try (SocketChannel client = SocketChannel.open()) {
      client.socket().connect(endpoint,10000);
      check(client.isConnected() && client.socket().getChannel() == client,"view connect");
      try (SocketChannel peer = server.accept()) {
        peer.socket().setSoTimeout(30);
        expect(SocketTimeoutException.class,() -> peer.socket().getInputStream().read());
        client.socket().getOutputStream().write(109);
        ByteBuffer buf = ByteBuffer.allocate(1);
        check(peer.read(buf) == 1 && buf.get(0) == 109,"view to channel");
        peer.socket().getOutputStream().close();
        check(!peer.isOpen(),"stream closes channel");
      }
    }
    System.out.println("adapters=classic,channel,timeout,stream-close");
  }

  private static void worker(ServerSocketChannel server) throws Exception {
    byte[] bytes = new byte[90003];
    for (int i=0; i<bytes.length; i++) bytes[i] = (byte)(i*73+1);
    CompletableFuture<Void> done = new CompletableFuture<>();
    Thread.startVirtualThread(() -> {
      try (SocketChannel peer = server.accept()) {
        ByteBuffer destination = ByteBuffer.allocateDirect(bytes.length);
        while (destination.hasRemaining()) check(peer.read(destination) > 0,"large transfer ended early");
        byte[] received = new byte[bytes.length];
        destination.flip().get(received);
        check(Arrays.equals(bytes,received),"large transfer");
        peer.write(ByteBuffer.wrap(new byte[]{41}));
        done.complete(null);
      } catch (Throwable error) { done.completeExceptionally(error); }
    });
    try (SocketChannel client = SocketChannel.open(endpoint)) {
      ByteBuffer source = ByteBuffer.wrap(bytes);
      while (source.hasRemaining()) check(client.write(source) > 0,"no progress on blocking write");
      check(client.socket().getInputStream().read() == 41,"acknowledgement");
    }
    done.get(10,TimeUnit.SECONDS);
    System.out.println("blocking=virtual-worker,90003-bytes");
  }

  private static void flow(ServerSocketChannel server) throws Exception {
    try (SocketChannel client = SocketChannel.open(endpoint);
         SocketChannel peer = server.accept();
         Selector selector = Selector.open()) {
      client.configureBlocking(false);
      SelectionKey writable = client.register(selector,SelectionKey.OP_WRITE);
      byte[] data = new byte[65536];
      Arrays.fill(data,(byte)77);
      ByteBuffer src = ByteBuffer.wrap(data);
      while (src.hasRemaining()) {
        selected(selector,writable,SelectionKey.OP_WRITE);
        check(client.write(src) > 0,"write ready");
      }
      ByteBuffer last = ByteBuffer.wrap(new byte[]{-89});
      int sent = client.write(last);
      if (guest) check(sent == 0 && last.position() == 0 && selector.selectNow() == 0,"ring backpressure");
      ByteBuffer drain = ByteBuffer.allocate(data.length + 1);
      check(peer.read(drain) > 0,"read progress");
      if (sent == 0) {
        selected(selector,writable,SelectionKey.OP_WRITE);
        check(client.write(last) == 1,"write after backpressure");
      }
      client.shutdownOutput();
      while (drain.hasRemaining()) check(peer.read(drain) > 0,"partial close");
      check(peer.read(ByteBuffer.allocate(1)) == -1,"expected EOF");
      check(Arrays.equals(data,Arrays.copyOf(drain.array(),data.length)) && drain.get(data.length) == -89,"ordered writes");
    }
    System.out.println("flow=65537-bytes,ordered,drain");
  }

  private static void asynchronousClose(ServerSocketChannel server) throws Exception {
    try (SocketChannel open = SocketChannel.open(endpoint); SocketChannel peer = server.accept()) {
      CompletableFuture<Void> entered = new CompletableFuture<>();
      CompletableFuture<Void> done = new CompletableFuture<>();
      Thread.startVirtualThread(() -> {
        try {
          entered.complete(null);
          peer.read(ByteBuffer.allocate(1));
          done.completeExceptionally(new AssertionError("read after close"));
        } catch (AsynchronousCloseException expected) { done.complete(null); }
        catch (Throwable problem) { done.completeExceptionally(problem); }
      });
      entered.get(10,TimeUnit.SECONDS);
      Thread.sleep(90);
      peer.close();
      done.get(10,TimeUnit.SECONDS);
      check(!peer.isOpen() && peer.socket().isClosed(),"asynchronous close state");
    }
    System.out.println("async-close=read-closed");
  }

  private static void interrupted(ServerSocketChannel server) throws Exception {
    CompletableFuture<Boolean> once = new CompletableFuture<>();
    Thread worker = Thread.startVirtualThread(() -> {
      try { server.accept(); once.complete(false); }
      catch (ClosedByInterruptException expected) { once.complete(Thread.currentThread().isInterrupted()); }
      catch (Throwable problem) { once.completeExceptionally(problem); }
    });
    Thread.sleep(60);
    worker.interrupt();
    check(once.get(10,TimeUnit.SECONDS) && !server.isOpen() && server.socket().isClosed(),"interrupt closes listener");
    System.out.println("interrupt=accept-closed");
  }

  public static void main(String[] args) throws Exception {
    boolean ipv6 = args[2].equals("::1");
    endpoint = new InetSocketAddress(InetAddress.getByName(args[2]),Integer.parseInt(args[0]));
    family = ipv6 ? StandardProtocolFamily.INET6 : StandardProtocolFamily.INET;
    String grant = (ipv6 ? "[::1]:" : "127.0.0.1:") + args[0];
    guest = args[1].equals("guest");
    if (args[1].equals("client-only")) {
      try (ServerSocketChannel server = ServerSocketChannel.open()) {
        expect(IOException.class,() -> server.bind(endpoint));
      }
      System.out.println("channels=denied");
      return;
    }
    if (args[1].equals("listen-only")) {
      InetSocketAddress other = new InetSocketAddress(InetAddress.getByName(ipv6 ? "127.0.0.1" : "::1"), endpoint.getPort());
      try (ServerSocketChannel mismatched = ServerSocketChannel.open()) {
        expect(IOException.class,() -> mismatched.bind(other));
      }
      try (ServerSocketChannel server = ServerSocketChannel.open();
           SocketChannel client = SocketChannel.open(); Selector selector = Selector.open()) {
        server.socket().bind(endpoint);
        client.configureBlocking(false);
        SelectionKey key = client.register(selector,SelectionKey.OP_CONNECT);
        check(!client.connect(endpoint),"unexpected synchronous connect");
        selected(selector,key,SelectionKey.OP_CONNECT);
        expect(IOException.class,client::finishConnect);
        check(!client.isOpen(),"failed channel not closed");
        server.configureBlocking(false);
        check(server.accept() == null,"unauthorized client");
      }
      System.out.println("channels=denied");
      return;
    }
    if (args[1].equals("denied")) {
      System.setProperty("doppio.tcp.listen",grant);
      System.setProperty("doppio.tcp.loopback",grant);
      System.setProperty("doppio.tcp.guest",grant);
      try (ServerSocketChannel server = ServerSocketChannel.open(); SocketChannel client = SocketChannel.open()) {
        expect(IOException.class,() -> server.bind(endpoint));
        expect(IOException.class,() -> client.connect(endpoint));
        check(!client.isOpen(),"failed client open");
      }
      System.out.println("channels=denied");
      return;
    }
    try (ServerSocketChannel server = ServerSocketChannel.open(family)) {
      check(server.provider() == SelectorProvider.provider() && server.socket().getChannel() == server,"server view");
      expect(NotYetBoundException.class,server::accept);
      check(server.bind(endpoint,5) == server && server.getLocalAddress().equals(endpoint),"channel bind");
      expect(AlreadyBoundException.class,() -> server.bind(endpoint));
      nonblocking(server);
      adapters(server);
      worker(server);
      flow(server);
      asynchronousClose(server);
      interrupted(server);
    }
  }
}
