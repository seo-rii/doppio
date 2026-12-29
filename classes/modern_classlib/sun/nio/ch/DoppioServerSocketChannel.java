package sun.nio.ch;

import java.io.IOException;
import java.net.*;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.Collections;
import java.util.Objects;
import java.util.Set;

/** TCP listener using the same grant, backlog and transport as ServerSocket. */
public final class DoppioServerSocketChannel extends ServerSocketChannel implements DoppioReady {
  private final View view;
  private final ProtocolFamily family;
  private final Object accepts = new Object();

  public DoppioServerSocketChannel(SelectorProvider provider, ProtocolFamily family) throws IOException {
    super(provider);
    DoppioSocketChannel.family(family);
    this.family = family;
    view = new View();
  }

  private final class View extends ServerSocket {
    View() throws IOException {}
    @Override public ServerSocketChannel getChannel() { return DoppioServerSocketChannel.this; }
    @Override public void bind(SocketAddress local, int backlog) throws IOException { getChannel().bind(local,backlog); }
    void bindTransport(SocketAddress local, int backlog) throws IOException { super.bind(local,backlog); }
    @Override public void close() throws IOException { getChannel().close(); }
    void closeTransport() throws IOException { super.close(); }
    @Override public Socket accept() throws IOException {
      synchronized (blockingLock()) {
        if (!isBlocking()) throw new IllegalBlockingModeException();
        return acceptChannel(false).socket();
      }
    }
    void receive(Socket target) throws IOException { super.implAccept(target); }
  }

  private void ensureOpen() throws ClosedChannelException {
    if (!isOpen()) throw new ClosedChannelException();
  }

  @Override public ServerSocket socket() { return view; }

  @Override public SocketAddress getLocalAddress() throws IOException {
    ensureOpen();
    return view.getLocalSocketAddress();
  }

  @Override public ServerSocketChannel bind(SocketAddress local, int backlog) throws IOException {
    synchronized (accepts) {
      ensureOpen();
      if (view.isBound()) throw new AlreadyBoundException();
      if (local != null) DoppioSocketChannel.address(local,family);
      view.bindTransport(local,backlog);
      return this;
    }
  }

  @Override public int readyOps(int interests) {
    return isOpen() && view.isBound() && DoppioSocketChannel.canAccept0(view)
        ? interests & SelectionKey.OP_ACCEPT : 0;
  }

  @Override public SocketChannel accept() throws IOException { return acceptChannel(true); }

  private DoppioSocketChannel acceptChannel(boolean channel) throws IOException {
    synchronized (accepts) {
      ensureOpen();
      if (!view.isBound()) throw new NotYetBoundException();
      boolean block = isBlocking();
      if (!block && !DoppioSocketChannel.canAccept0(view)) return null;
      DoppioSocketChannel peer = new DoppioSocketChannel(provider(),family);
      boolean accepted = false;
      if (block) begin();
      try {
        ensureOpen();
        DoppioSocketChannel.configureAccept0(view,channel,!block);
        view.receive(peer.socket());
        peer.established();
        accepted = true;
        return peer;
      } catch (SocketTimeoutException timeout) {
        if (!block) return null;
        throw timeout;
      } finally {
        if (!accepted) peer.close();
        if (block) end(accepted);
      }
    }
  }

  @Override public Set<SocketOption<?>> supportedOptions() { return Collections.emptySet(); }
  @Override public <T> T getOption(SocketOption<T> option) throws IOException {
    Objects.requireNonNull(option);
    throw new UnsupportedOperationException("TCP listener option unavailable");
  }
  @Override public <T> ServerSocketChannel setOption(SocketOption<T> option, T value) throws IOException {
    Objects.requireNonNull(option);
    throw new UnsupportedOperationException("TCP listener option unavailable");
  }

  @Override protected void implConfigureBlocking(boolean block) {
    // The channel supplies its current mode for each accept.
  }

  @Override protected void implCloseSelectableChannel() throws IOException {
    try { view.closeTransport(); }
    finally { DoppioReady.signal(); }
  }
}
