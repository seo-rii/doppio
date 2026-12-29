package sun.nio.ch;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.Collections;
import java.util.Objects;
import java.util.Set;

/** One SDK SocketImpl serves both views. The host enforces the same
 * endpoint grant as for classic blocking TCP sockets. */
public final class DoppioSocketChannel extends SocketChannel implements DoppioReady {
  private static final int CHUNK = 16384;
  private static final Set<SocketOption<?>> HOST_OPTIONS = Collections.unmodifiableSet(
      new java.util.HashSet<SocketOption<?>>(java.util.Arrays.asList(
          StandardSocketOptions.TCP_NODELAY,StandardSocketOptions.SO_KEEPALIVE)));
  private final View view;
  private final ProtocolFamily family;
  private volatile boolean noDelay, keepAlive;
  private final boolean options = supportsOptions0();
  private final Object reads = new Object();
  private final Object writes = new Object();
  private final Object connection = new Object();
  private volatile boolean connected, pending, completed;
  private IOException failure;

  private static native boolean supportsOptions0();
  private static native void setOptions0(Socket socket, boolean noDelay, boolean keepAlive) throws SocketException;
  private static native void checkClient0(int port) throws IOException;
  private static native int ready0(Socket socket);
  private static native int read0(Socket socket, byte[] bytes, boolean blocking) throws IOException;
  private static native int writeNow0(Socket socket, byte[] bytes) throws IOException;
  static native boolean canAccept0(ServerSocket server);
  static native void configureAccept0(ServerSocket server, boolean channel, boolean now) throws IOException;

  static void family(ProtocolFamily protocol) {
    if (Objects.requireNonNull(protocol) != StandardProtocolFamily.INET && protocol != StandardProtocolFamily.INET6)
      throw new UnsupportedOperationException("Only IPv4 and IPv6 loopback are available");
  }

  static InetSocketAddress address(SocketAddress value, ProtocolFamily family) {
    if (!(Objects.requireNonNull(value) instanceof InetSocketAddress)) throw new UnsupportedAddressTypeException();
    InetSocketAddress inet = (InetSocketAddress) value;
    if (inet.isUnresolved()) throw new UnresolvedAddressException();
    if (family == StandardProtocolFamily.INET && !(inet.getAddress() instanceof Inet4Address)) throw new UnsupportedAddressTypeException();
    return inet;
  }

  public DoppioSocketChannel(SelectorProvider provider, ProtocolFamily protocol) {
    super(provider);
    family(protocol);
    this.family = protocol;
    view = new View();
  }

  private final class View extends Socket {
    View() { super(Proxy.NO_PROXY); }
    @Override public SocketChannel getChannel() { return DoppioSocketChannel.this; }
    @Override public boolean isConnected() { return !pending && super.isConnected(); }
    public Set<SocketOption<?>> supportedOptions() { return getChannel().supportedOptions(); }
    public <T> T getOption(SocketOption<T> option) throws IOException { return getChannel().getOption(option); }
    public <T> Socket setOption(SocketOption<T> option, T value) throws IOException {
      getChannel().setOption(option,value);
      return this;
    }
    private void checkOption() throws SocketException {
      if (isClosed() || !options) throw new SocketException("TCP option unavailable");
    }
    @Override public void setTcpNoDelay(boolean on) throws SocketException {
      checkOption();
      changeOption(StandardSocketOptions.TCP_NODELAY,on);
    }
    @Override public void setKeepAlive(boolean on) throws SocketException {
      checkOption();
      changeOption(StandardSocketOptions.SO_KEEPALIVE,on);
    }
    @Override public boolean getTcpNoDelay() throws SocketException { checkOption(); return noDelay; }
    @Override public boolean getKeepAlive() throws SocketException { checkOption(); return keepAlive; }
    @Override public void bind(SocketAddress local) throws IOException { getChannel().bind(local); }
    @Override public void connect(SocketAddress remote, int timeout) throws IOException {
      if (timeout < 0) throw new IllegalArgumentException("Negative timeout");
      synchronized (blockingLock()) {
        checkBlocking();
        initiate(remote,timeout);
      }
    }
    void establish(InetSocketAddress remote, int timeout) throws IOException {
      // Do not fall back to the browser's legacy WebSocket path.
      checkClient0(remote.getPort());
      super.connect(remote,timeout);
    }
    @Override public void close() throws IOException { getChannel().close(); }
    void closeTransport() throws IOException { super.close(); }
    void writeBlocking(byte[] bytes) throws IOException { super.getOutputStream().write(bytes); }

    @Override public InputStream getInputStream() throws IOException {
      return new FilterInputStream(super.getInputStream()) {
        @Override public int read() throws IOException {
          synchronized (reads) { checkBlocking(); return in.read(); }
        }
        @Override public int read(byte[] bytes, int offset, int length) throws IOException {
          synchronized (reads) { checkBlocking(); return in.read(bytes,offset,length); }
        }
        @Override public void close() throws IOException { View.this.close(); }
      };
    }

    @Override public OutputStream getOutputStream() throws IOException {
      return new FilterOutputStream(super.getOutputStream()) {
        @Override public void write(int value) throws IOException {
          synchronized (writes) { checkBlocking(); out.write(value); }
        }
        @Override public void write(byte[] bytes, int offset, int length) throws IOException {
          synchronized (writes) { checkBlocking(); out.write(bytes,offset,length); }
        }
        @Override public void close() throws IOException { View.this.close(); }
      };
    }
  }

  private void checkBlocking() {
    if (!isBlocking()) throw new IllegalBlockingModeException();
  }

  private void ensureOpen() throws ClosedChannelException {
    if (!isOpen()) throw new ClosedChannelException();
  }

  private void ensureConnected() throws ClosedChannelException {
    ensureOpen();
    if (!connected) throw new NotYetConnectedException();
  }

  private synchronized void changeOption(SocketOption<?> option, boolean enabled) throws SocketException {
    boolean delay = option == StandardSocketOptions.TCP_NODELAY ? enabled : noDelay;
    boolean alive = option == StandardSocketOptions.SO_KEEPALIVE ? enabled : keepAlive;
    if (connected) setOptions0(view,delay,alive);
    noDelay = delay;
    keepAlive = alive;
  }

  synchronized void established() throws SocketException {
    if (options) setOptions0(view,noDelay,keepAlive);
    connected = true;
  }

  @Override public Socket socket() { return view; }
  @Override public boolean isConnected() { return connected && isOpen(); }
  @Override public boolean isConnectionPending() { return pending && isOpen(); }

  @Override public SocketAddress getLocalAddress() throws IOException {
    ensureOpen();
    return view.getLocalSocketAddress();
  }

  @Override public SocketAddress getRemoteAddress() throws IOException {
    ensureOpen();
    return connected ? view.getRemoteSocketAddress() : null;
  }

  @Override public SocketChannel bind(SocketAddress local) throws IOException {
    ensureOpen();
    if (pending) throw new ConnectionPendingException();
    if (view.isBound()) throw new AlreadyBoundException();
    throw new UnsupportedOperationException("Explicit TCP client bind unavailable");
  }

  @Override public boolean connect(SocketAddress remote) throws IOException {
    return initiate(remote,0);
  }

  private boolean initiate(SocketAddress remote, int timeout) throws IOException {
    synchronized (reads) {
      synchronized (writes) {
        ensureOpen();
        if (connected) throw new AlreadyConnectedException();
        if (pending) throw new ConnectionPendingException();
        InetSocketAddress target = address(remote,family);
        if (!isBlocking()) {
          pending = true;
          Thread worker = new Thread(() -> completeConnect(target), "Doppio TCP connect");
          worker.setDaemon(true);
          worker.start();
          return false;
        }
        boolean done = false;
        begin();
        try {
          ensureOpen();
          view.establish(target,timeout);
          established();
          done = true;
          return true;
        } catch (IOException error) {
          if (isOpen()) { done = true; close(); }
          throw error;
        } finally { end(done); }
      }
    }
  }

  private void completeConnect(InetSocketAddress target) {
    try {
      ensureOpen();
      view.establish(target,0);
    } catch (IOException error) {
      failure = error;
    } catch (RuntimeException error) {
      failure = new IOException("TCP connection failed",error);
    }
    synchronized (connection) {
      completed = true;
      connection.notifyAll();
    }
    DoppioReady.signal();
  }

  @Override public boolean finishConnect() throws IOException {
    synchronized (connection) {
      ensureOpen();
      if (connected) return true;
      if (!pending) throw new NoConnectionPendingException();
      while (!completed) {
        if (!isBlocking()) return false;
        try { connection.wait(); }
        catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          close();
          throw new ClosedByInterruptException();
        }
        if (!isOpen()) throw new AsynchronousCloseException();
      }
      pending = false;
      if (failure != null) {
        close();
        throw failure;
      }
      established();
      return true;
    }
  }

  @Override public int readyOps(int interests) {
    if (!isOpen()) return 0;
    if (pending) return completed ? SelectionKey.OP_CONNECT & interests : 0;
    return connected ? ready0(view) & interests : 0;
  }

  @Override public SocketChannel shutdownInput() throws IOException {
    ensureConnected();
    if (!view.isInputShutdown()) view.shutdownInput();
    return this;
  }

  @Override public SocketChannel shutdownOutput() throws IOException {
    ensureConnected();
    if (!view.isOutputShutdown()) view.shutdownOutput();
    return this;
  }

  private static int size(ByteBuffer[] buffers, int offset, int length, boolean input) {
    if (offset < 0 || length < 0 || offset > buffers.length - length) throw new IndexOutOfBoundsException();
    int total = 0;
    for (int i = offset; i < offset + length; i++) {
      ByteBuffer buffer = Objects.requireNonNull(buffers[i]);
      if (input && buffer.isReadOnly()) throw new IllegalArgumentException("Read-only destination");
      total += Math.min(CHUNK - total,buffer.remaining());
    }
    return total;
  }

  @Override public int read(ByteBuffer buffer) throws IOException {
    return (int) read(new ByteBuffer[]{buffer},0,1);
  }

  @Override public long read(ByteBuffer[] buffers, int offset, int length) throws IOException {
    int size = size(buffers,offset,length,true);
    synchronized (reads) {
      ensureConnected();
      if (view.isInputShutdown()) return -1;
      if (size == 0) return 0;
      byte[] bytes = new byte[size];
      boolean block = isBlocking(), done = false;
      if (block) begin();
      try {
        ensureOpen();
        int count = read0(view,bytes,block);
        done = count > 0;
        int copied = 0;
        for (int i = offset; i < offset + length && copied < count; i++) {
          int n = Math.min(count - copied,buffers[i].remaining());
          buffers[i].put(bytes,copied,n);
          copied += n;
        }
        return count;
      } finally {
        if (block) end(done);
      }
    }
  }

  @Override public int write(ByteBuffer buffer) throws IOException {
    return (int) write(new ByteBuffer[]{buffer},0,1);
  }

  @Override public long write(ByteBuffer[] buffers, int offset, int length) throws IOException {
    int size = size(buffers,offset,length,false);
    synchronized (writes) {
      ensureConnected();
      if (view.isOutputShutdown()) throw new ClosedChannelException();
      if (size == 0) return 0;
      byte[] bytes = new byte[size];
      int copied = 0;
      for (int i = offset; i < offset + length && copied < size; i++) {
        int n = Math.min(size - copied,buffers[i].remaining());
        buffers[i].duplicate().get(bytes,copied,n);
        copied += n;
      }
      boolean block = isBlocking(), done = false;
      if (block) begin();
      try {
        ensureOpen();
        int count = size;
        if (block) view.writeBlocking(bytes);
        else count = writeNow0(view,bytes);
        done = count > 0;
        int remaining = count;
        for (int i = offset; i < offset + length && remaining > 0; i++) {
          ByteBuffer buffer = buffers[i];
          int n = Math.min(remaining,buffer.remaining());
          buffer.position(buffer.position() + n);
          remaining -= n;
        }
        return count;
      } finally {
        if (block) end(done);
      }
    }
  }

  @Override public Set<SocketOption<?>> supportedOptions() {
    return options ? HOST_OPTIONS : Collections.emptySet();
  }
  @Override public <T> T getOption(SocketOption<T> option) throws IOException {
    if (!supportedOptions().contains(Objects.requireNonNull(option))) throw new UnsupportedOperationException();
    ensureOpen();
    return option.type().cast(option == StandardSocketOptions.TCP_NODELAY ? noDelay : keepAlive);
  }
  @Override public <T> SocketChannel setOption(SocketOption<T> option, T value) throws IOException {
    if (!supportedOptions().contains(Objects.requireNonNull(option))) throw new UnsupportedOperationException();
    if (!(value instanceof Boolean)) throw new IllegalArgumentException("Expected boolean socket option");
    ensureOpen();
    changeOption(option,(Boolean)value);
    return this;
  }

  @Override protected void implConfigureBlocking(boolean block) {
    // The shared transport receives the current channel mode per operation.
  }

  @Override protected void implCloseSelectableChannel() throws IOException {
    try { view.closeTransport(); }
    finally {
      synchronized (connection) { connection.notifyAll(); }
      DoppioReady.signal();
    }
  }
}
