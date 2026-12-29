package java.net;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/** Typed options for Doppio's built-in IPv4 datagram provider only. */
final class DoppioDatagrams {
  private DoppioDatagrams() {}

  private static final Set<SocketOption<?>> SUPPORTED;
  static {
    Set<SocketOption<?>> options = new LinkedHashSet<>();
    options.add(StandardSocketOptions.SO_SNDBUF);
    options.add(StandardSocketOptions.SO_RCVBUF);
    options.add(StandardSocketOptions.SO_REUSEADDR);
    options.add(StandardSocketOptions.SO_BROADCAST);
    SUPPORTED = Collections.unmodifiableSet(options);
  }

  static Set<SocketOption<?>> supported() { return SUPPORTED; }

  private static int key(SocketOption<?> option) {
    if (option == StandardSocketOptions.SO_RCVBUF) return SocketOptions.SO_RCVBUF;
    if (option == StandardSocketOptions.SO_SNDBUF) return SocketOptions.SO_SNDBUF;
    if (option == StandardSocketOptions.SO_REUSEADDR) return SocketOptions.SO_REUSEADDR;
    if (option == StandardSocketOptions.SO_BROADCAST) return SocketOptions.SO_BROADCAST;
    throw new UnsupportedOperationException("Unsupported datagram option");
  }

  static Object get(DatagramSocketImpl impl, SocketOption<?> option) throws IOException {
    return impl.getOption(key(option));
  }

  static void set(DatagramSocketImpl impl, SocketOption<?> option, Object value) throws IOException {
    int key = key(option);
    if (!option.type().isInstance(value)) throw new IllegalArgumentException("Invalid socket option value");
    if (value instanceof Integer && (Integer) value < 0) throw new IllegalArgumentException("Negative buffer size");
    impl.setOption(key, value);
  }

  static int checkedPort(InetSocketAddress address) throws SocketException {
    if (address.getPort() == 0) throw new SocketException("Cannot connect to port zero");
    return address.getPort();
  }

  static void connect(DatagramSocket socket, InetAddress address, int port) {
    if (address == null) throw new IllegalArgumentException("Missing address");
    try {
      socket.connect(new InetSocketAddress(address, port));
    } catch (SocketException ex) {
      throw new UncheckedIOException(ex);
    }
  }

  static void bindFailed(DatagramSocketImpl impl) {
    // A failed VM bind releases just the attempted host handle. Leave this
    // provider open so the caller can bind the Java socket again.
    if (!impl.getClass().getName().equals("java.net.PlainDatagramSocketImpl")) impl.close();
  }
}
