package sun.nio.ch;

import java.io.IOException;
import java.net.SocketAddress;
import java.net.SocketOption;
import java.nio.channels.*;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import sun.nio.ch.DoppioAsyncProvider.*;

/** Accept operations retain the listener's group, including its shutdown policy. */
final class DoppioAsyncServer extends AsynchronousServerSocketChannel {
  private final Endpoint endpoint;
  private final ServerSocketChannel server;

  DoppioAsyncServer(Group group) throws IOException {
    super(group.provider());
    server = ServerSocketChannel.open();
    endpoint = new Endpoint(group, server);
  }

  @Override public boolean isOpen() { return server.isOpen(); }
  @Override public void close() throws IOException { endpoint.close(); }
  @Override public SocketAddress getLocalAddress() throws IOException { return server.getLocalAddress(); }
  @Override public AsynchronousServerSocketChannel bind(SocketAddress local, int backlog) throws IOException {
    server.bind(local, backlog);
    return this;
  }
  @Override public Set<SocketOption<?>> supportedOptions() { return server.supportedOptions(); }
  @Override public <T> T getOption(SocketOption<T> option) throws IOException { return server.getOption(option); }
  @Override public <T> AsynchronousServerSocketChannel setOption(SocketOption<T> option, T value) throws IOException {
    server.setOption(option, value);
    return this;
  }

  @Override public Future<AsynchronousSocketChannel> accept() { return start(null, null); }
  @Override public <A> void accept(A attachment, CompletionHandler<AsynchronousSocketChannel,? super A> handler) {
    start(attachment, Objects.requireNonNull(handler));
  }

  private <A> Future<AsynchronousSocketChannel> start(A attachment, CompletionHandler<AsynchronousSocketChannel,? super A> handler) {
    synchronized (endpoint.group) {
      if (isOpen() && !server.socket().isBound()) throw new NotYetBoundException();
      return endpoint.start(SelectionKey.OP_ACCEPT, 0, TimeUnit.MILLISECONDS, attachment, handler, result -> {
        SocketChannel accepted = server.accept();
        if (accepted == null) return;
        try { result.complete(new DoppioAsyncSocket(endpoint.group, accepted)); }
        catch (ShutdownChannelGroupException stopped) { throw new IOException(stopped); }
      });
    }
  }
}
