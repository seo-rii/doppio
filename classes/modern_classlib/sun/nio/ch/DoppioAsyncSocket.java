package sun.nio.ch;

import java.io.IOException;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import sun.nio.ch.DoppioAsyncProvider.*;

/** Reuse the nonblocking SDK socket and the grants checked by its transport. */
final class DoppioAsyncSocket extends AsynchronousSocketChannel {
  private final Endpoint endpoint;
  private final SocketChannel socket;

  DoppioAsyncSocket(Group group, SocketChannel socket) throws IOException {
    super(group.provider());
    this.socket = socket;
    endpoint = new Endpoint(group, socket);
  }

  @Override public boolean isOpen() { return socket.isOpen(); }
  @Override public void close() throws IOException { endpoint.close(); }
  @Override public SocketAddress getLocalAddress() throws IOException { return socket.getLocalAddress(); }
  @Override public SocketAddress getRemoteAddress() throws IOException { return socket.getRemoteAddress(); }
  @Override public AsynchronousSocketChannel bind(SocketAddress local) throws IOException {
    socket.bind(local);
    return this;
  }
  @Override public Set<SocketOption<?>> supportedOptions() { return socket.supportedOptions(); }
  @Override public <T> T getOption(SocketOption<T> option) throws IOException { return socket.getOption(option); }
  @Override public <T> AsynchronousSocketChannel setOption(SocketOption<T> option, T value) throws IOException {
    socket.setOption(option, value);
    return this;
  }
  @Override public AsynchronousSocketChannel shutdownInput() throws IOException {
    socket.shutdownInput();
    DoppioSelector.signal();
    return this;
  }
  @Override public AsynchronousSocketChannel shutdownOutput() throws IOException {
    socket.shutdownOutput();
    DoppioSelector.signal();
    return this;
  }

  @Override public Future<Void> connect(SocketAddress remote) {
    return beginConnect(remote, null, null);
  }
  @Override public <A> void connect(SocketAddress remote, A attachment, CompletionHandler<Void,? super A> handler) {
    beginConnect(remote, attachment, Objects.requireNonNull(handler));
  }

  private <A> Future<Void> beginConnect(SocketAddress remote, A attachment, CompletionHandler<Void,? super A> handler) {
    synchronized (endpoint.group) {
      if (isOpen()) {
        DoppioSocketChannel.address(remote, StandardProtocolFamily.INET6);
        if (socket.isConnected()) throw new AlreadyConnectedException();
      }
      return endpoint.start(SelectionKey.OP_CONNECT, 0, TimeUnit.MILLISECONDS, attachment, handler, result -> {
        if (socket.isConnectionPending() ? socket.finishConnect() : socket.connect(remote)) result.complete(null);
      });
    }
  }

  @Override public Future<Integer> read(ByteBuffer dst) { return single(true, dst, 0, TimeUnit.MILLISECONDS, null, null); }
  @Override public Future<Integer> write(ByteBuffer src) { return single(false, src, 0, TimeUnit.MILLISECONDS, null, null); }
  @Override public <A> void read(ByteBuffer dst, long timeout, TimeUnit unit, A attachment,
                                 CompletionHandler<Integer,? super A> handler) {
    single(true, dst, timeout, unit, attachment, Objects.requireNonNull(handler));
  }
  @Override public <A> void write(ByteBuffer src, long timeout, TimeUnit unit, A attachment,
                                  CompletionHandler<Integer,? super A> handler) {
    single(false, src, timeout, unit, attachment, Objects.requireNonNull(handler));
  }
  @Override public <A> void read(ByteBuffer[] dsts, int offset, int length, long timeout, TimeUnit unit,
                                 A attachment, CompletionHandler<Long,? super A> handler) {
    vector(true, dsts, offset, length, timeout, unit, attachment, Objects.requireNonNull(handler));
  }
  @Override public <A> void write(ByteBuffer[] srcs, int offset, int length, long timeout, TimeUnit unit,
                                  A attachment, CompletionHandler<Long,? super A> handler) {
    vector(false, srcs, offset, length, timeout, unit, attachment, Objects.requireNonNull(handler));
  }

  private <A> Future<Integer> single(boolean input, ByteBuffer buffer, long timeout, TimeUnit unit,
                                      A attachment, CompletionHandler<Integer,? super A> handler) {
    return transfer(input, new ByteBuffer[]{buffer}, 0, 1, timeout, unit, attachment, handler,
                    count -> Integer.valueOf((int) count));
  }

  private <A> void vector(boolean input, ByteBuffer[] buffers, int offset, int length, long timeout, TimeUnit unit,
                          A attachment, CompletionHandler<Long,? super A> handler) {
    transfer(input, buffers, offset, length, timeout, unit, attachment, handler, count -> Long.valueOf(count));
  }

  private <V,A> Future<V> transfer(boolean input, ByteBuffer[] buffers, int offset, int length, long timeout,
                                   TimeUnit unit, A attachment, CompletionHandler<V,? super A> handler,
                                   java.util.function.LongFunction<V> convert) {
    Objects.requireNonNull(unit);
    if (offset < 0 || length < 0 || offset > buffers.length - length) throw new IndexOutOfBoundsException();
    boolean empty = true;
    for (int i = offset; i < offset + length; i++) {
      ByteBuffer buffer = Objects.requireNonNull(buffers[i]);
      if (input && buffer.isReadOnly()) throw new IllegalArgumentException("Read-only destination");
      if (buffer.hasRemaining()) empty = false;
    }
    final boolean zero = empty;
    synchronized (endpoint.group) {
      if (isOpen() && !socket.isConnected()) throw new NotYetConnectedException();
      return endpoint.start(input ? SelectionKey.OP_READ : SelectionKey.OP_WRITE, timeout, unit, attachment, handler,
          result -> {
            long count = input ? socket.read(buffers, offset, length) : socket.write(buffers, offset, length);
            if (count != 0 || zero) result.complete(convert.apply(count));
          });
    }
  }
}
