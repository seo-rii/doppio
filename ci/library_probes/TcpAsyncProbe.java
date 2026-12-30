package classes.modern_test;

import java.io.IOException;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.AsynchronousChannelProvider;
import java.util.concurrent.*;

public final class TcpAsyncProbe {
  private static InetSocketAddress endpoint;
  private static boolean guest;
  private static final String WORKER = "channel-handler";

  static void check(boolean pass, String message) {
    if (!pass) throw new AssertionError(message);
  }

  interface Action { void run() throws Exception; }
  static void expect(Class<? extends Throwable> type, Action action) throws Exception {
    try { action.run(); }
    catch (Exception problem) {
      if (!type.isInstance(problem)) throw problem;
      return;
    }
    throw new AssertionError("Expected " + type.getName());
  }

  static <T> T get(Future<T> future) throws Exception { return future.get(20, TimeUnit.SECONDS); }

  static void failure(Class<? extends Throwable> type, Future<?> future) throws Exception {
    try { get(future); }
    catch (ExecutionException error) {
      if (!type.isInstance(error.getCause())) throw error;
      return;
    }
    throw new AssertionError("Expected asynchronous " + type.getName());
  }

  static final class Handler<V> extends CompletableFuture<V> implements CompletionHandler<V,Object> {
    private final Object tag = new Object();
    private void verify(Object attachment) {
      if (attachment != tag || !WORKER.equals(Thread.currentThread().getName()))
        completeExceptionally(new AssertionError("Wrong attachment or thread"));
    }
    @Override public void completed(V value, Object attachment) {
      verify(attachment);
      complete(value);
    }
    @Override public void failed(Throwable problem, Object attachment) {
      verify(attachment);
      completeExceptionally(problem);
    }
  }

  static void exchange(AsynchronousChannelGroup group, AsynchronousServerSocketChannel server) throws Exception {
    try (AsynchronousSocketChannel client = AsynchronousSocketChannel.open(group)) {
      check(client.provider() == group.provider(), "client provider");
      check(client.getRemoteAddress() == null && client.getLocalAddress() == null, "unconnected addresses");
      expect(NotYetConnectedException.class, () -> client.read(ByteBuffer.allocate(1)));
      expect(UnsupportedAddressTypeException.class, () -> client.connect(new SocketAddress() {}));
      expect(UnresolvedAddressException.class, () -> client.connect(InetSocketAddress.createUnresolved("invalid", 7)));
      if (!guest) {
        check(client.supportedOptions().contains(StandardSocketOptions.TCP_NODELAY), "TCP_NODELAY");
        client.setOption(StandardSocketOptions.TCP_NODELAY, true);
      }
      Handler<AsynchronousSocketChannel> next = new Handler<>();
      server.accept(next.tag, next);
      expect(AcceptPendingException.class, server::accept);
      check(get(client.connect(endpoint)) == null, "connect");
      expect(AlreadyConnectedException.class, () -> client.connect(endpoint));
      try (AsynchronousSocketChannel peer = get(next)) {
        check(peer.provider() == group.provider(), "accepted provider");
        check(endpoint.equals(peer.getLocalAddress()) && endpoint.equals(client.getRemoteAddress()), "endpoint");
        check(client.getLocalAddress().equals(peer.getRemoteAddress()), "peer");
        if (!guest) check(client.getOption(StandardSocketOptions.TCP_NODELAY), "option");
        System.out.println("open=provider,accept,connect,addresses,pending");

        expect(IllegalArgumentException.class, () -> peer.read(ByteBuffer.allocate(1).asReadOnlyBuffer()));
        check(get(peer.read(ByteBuffer.allocate(0))) == 0, "empty read");
        check(get(peer.write(ByteBuffer.allocateDirect(0))) == 0, "empty write");
        ByteBuffer first = ByteBuffer.allocateDirect(1);
        Future<Integer> read = peer.read(first);
        expect(ReadPendingException.class, () -> peer.read(ByteBuffer.allocate(1)));
        expect(TimeoutException.class, () -> read.get(5, TimeUnit.MILLISECONDS));
        check(!read.isDone(), "pending read");
        check(get(client.write(ByteBuffer.wrap(new byte[]{42}))) == 1, "write");
        check(get(read) == 1 && first.get(0) == 42 && !read.cancel(true), "read");

        Handler<Long> received = new Handler<>(), sent = new Handler<>();
        ByteBuffer[] dst = {ByteBuffer.allocate(1), ByteBuffer.allocateDirect(2), ByteBuffer.allocate(3)};
        ByteBuffer[] src = {ByteBuffer.wrap(new byte[]{0}), ByteBuffer.wrap(new byte[]{1,2,3}),
                            ByteBuffer.wrap(new byte[]{4,5}).asReadOnlyBuffer()};
        peer.read(dst, 1, 2, 12, TimeUnit.SECONDS, received.tag, received);
        client.write(src, 1, 2, 12, TimeUnit.SECONDS, sent.tag, sent);
        check(get(sent) == 5L && get(received) == 5L, "vector transfer");
        check(src[0].position() == 0 && dst[0].position() == 0, "offset");
        check(src[1].position() == 3 && src[2].position() == 2, "source positions");
        check(dst[1].position() == 2 && dst[2].position() == 3, "target positions");
        check(dst[1].get(0) == 1 && dst[1].get(1) == 2 && dst[2].get(0) == 3
              && dst[2].get(1) == 4 && dst[2].get(2) == 5, "received bytes");
        client.shutdownOutput();
        check(get(peer.read(ByteBuffer.allocate(1))) == -1, "EOF");
        failure(ClosedChannelException.class, client.write(ByteBuffer.allocate(1)));
        check(get(peer.write(ByteBuffer.wrap(new byte[]{9}))) == 1, "full duplex");
        check(get(client.read(ByteBuffer.allocate(1))) == 1, "client read");
        System.out.println("io=future,handler,scatter,gather,direct,half-close,EOF");
      }
    }
  }

  static void timeouts(AsynchronousChannelGroup group, AsynchronousServerSocketChannel server) throws Exception {
    try (AsynchronousSocketChannel client = AsynchronousSocketChannel.open(group)) {
      Future<AsynchronousSocketChannel> next = server.accept();
      Handler<Void> connection = new Handler<>();
      client.connect(endpoint, connection.tag, connection);
      check(get(connection) == null, "connected");
      try (AsynchronousSocketChannel peer = get(next)) {
        Handler<Integer> late = new Handler<>();
        ByteBuffer buffer = ByteBuffer.allocate(1);
        peer.read(buffer, 40, TimeUnit.MILLISECONDS, late.tag, late);
        failure(InterruptedByTimeoutException.class, late);
        check(buffer.position() == 0 && peer.isOpen(), "timeout changed state");
        expect(IllegalStateException.class, () -> peer.read(buffer));
        Future<Integer> read = client.read(buffer);
        check(read.cancel(false) && read.isCancelled() && client.isOpen(), "cancel");
        expect(CancellationException.class, () -> get(read));
        expect(IllegalStateException.class, () -> client.read(buffer));
        check(get(peer.write(ByteBuffer.wrap(new byte[]{73}))) == 1, "output still usable");
      }
    }
    System.out.println("lifecycle=timeout,cancel,other-direction-open");
  }

  static void defaultGroup(AsynchronousServerSocketChannel server) throws Exception {
    try (AsynchronousSocketChannel client = AsynchronousSocketChannel.open()) {
      Future<AsynchronousSocketChannel> next = server.accept();
      get(client.connect(endpoint));
      try (AsynchronousSocketChannel peer = get(next)) {
        Future<Integer> read = client.read(ByteBuffer.allocate(2));
        check(read.cancel(true) && !client.isOpen(), "interrupt cancellation");
        expect(CancellationException.class, () -> get(read));
        check(get(peer.read(ByteBuffer.allocate(1))) == -1, "cancel EOF");
      }
    }

    try (AsynchronousSocketChannel client = AsynchronousSocketChannel.open()) {
      Future<AsynchronousSocketChannel> next = server.accept();
      get(client.connect(endpoint));
      try (AsynchronousSocketChannel peer = get(next)) {
        Future<Integer> read = client.read(ByteBuffer.allocate(4));
        client.close();
        failure(AsynchronousCloseException.class, read);
        failure(ClosedChannelException.class, client.read(ByteBuffer.allocate(1)));
        check(get(peer.read(ByteBuffer.allocate(1))) == -1, "close EOF");
      }
    }
    System.out.println("default=interrupt-cancel,asynchronous-read-close,EOF");
  }

  static void groups() throws Exception {
    ExecutorService pool = Executors.newSingleThreadExecutor();
    AsynchronousChannelGroup group = AsynchronousChannelGroup.withThreadPool(pool);
    AsynchronousSocketChannel client = AsynchronousSocketChannel.open(group);
    group.shutdown();
    check(group.isShutdown() && !group.isTerminated() && client.isOpen(), "graceful");
    expect(ShutdownChannelGroupException.class, () -> AsynchronousSocketChannel.open(group));
    client.close();
    check(group.awaitTermination(12, TimeUnit.SECONDS) && pool.isShutdown(), "custom pool");
    System.out.println("group=custom-pool,graceful,shutdown-now,asynchronous-close");
  }

  static void denied(String mode) throws Exception {
    try (AsynchronousServerSocketChannel server = AsynchronousServerSocketChannel.open();
         AsynchronousSocketChannel client = AsynchronousSocketChannel.open()) {
      if (mode.equals("listen-only")) server.bind(endpoint);
      else expect(IOException.class, () -> server.bind(endpoint));
      if (!mode.equals("client-only")) {
        failure(IOException.class, client.connect(endpoint));
        check(!client.isOpen(), "failed connect still open");
      }
    }
    System.out.println("channels=denied");
  }

  public static void main(String[] args) throws Exception {
    endpoint = new InetSocketAddress(InetAddress.getByName(args[2]), Integer.parseInt(args[0]));
    guest = args[1].equals("guest");
    if (!guest && !args[1].equals("serve")) {
      String grant = (args[2].contains(":") ? "[::1]" : "127.0.0.1") + ":" + args[0];
      System.setProperty("doppio.tcp.listen", grant);
      System.setProperty("doppio.tcp.loopback", grant);
      System.setProperty("doppio.tcp.guest", grant);
      denied(args[1]);
      return;
    }
    AsynchronousChannelGroup group = AsynchronousChannelGroup.withFixedThreadPool(1, task -> new Thread(task, WORKER));
    try (AsynchronousServerSocketChannel server = AsynchronousServerSocketChannel.open(group)) {
      check(server.provider() == AsynchronousChannelProvider.provider(), "provider");
      expect(NotYetBoundException.class, server::accept);
      check(server.bind(endpoint, 5) == server && endpoint.equals(server.getLocalAddress()), "bind");
      expect(AlreadyBoundException.class, () -> server.bind(endpoint));
      exchange(group, server);
      timeouts(group, server);
      defaultGroup(server);
      Handler<AsynchronousSocketChannel> next = new Handler<>();
      server.accept(next.tag, next);
      group.shutdownNow();
      failure(AsynchronousCloseException.class, next);
      check(!server.isOpen(), "shutdown");
      failure(ClosedChannelException.class, server.accept());
    } finally { group.shutdownNow(); }
    check(group.awaitTermination(12, TimeUnit.SECONDS) && group.isTerminated(), "termination");
    groups();
  }
}
