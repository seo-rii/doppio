package java.net;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/** Typed options for Doppio's built-in datagram provider only. */
final class DoppioDatagrams {
  private DoppioDatagrams() {}

  private static final Set<SocketOption<?>> SUPPORTED;
  static {
    Set<SocketOption<?>> options = new LinkedHashSet<>();
    options.add(StandardSocketOptions.SO_SNDBUF);
    options.add(StandardSocketOptions.SO_RCVBUF);
    options.add(StandardSocketOptions.SO_REUSEADDR);
    options.add(StandardSocketOptions.SO_BROADCAST);
    options.add(StandardSocketOptions.IP_MULTICAST_IF);
    options.add(StandardSocketOptions.IP_MULTICAST_LOOP);
    options.add(StandardSocketOptions.IP_MULTICAST_TTL);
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
    if (option == StandardSocketOptions.IP_MULTICAST_TTL) return impl.getTimeToLive();
    if (option == StandardSocketOptions.IP_MULTICAST_IF) {
      NetworkInterface device = (NetworkInterface) impl.getOption(SocketOptions.IP_MULTICAST_IF2);
      return device.getIndex() > 0 ? device : null;
    }
    if (option == StandardSocketOptions.IP_MULTICAST_LOOP)
      return !(Boolean) impl.getOption(SocketOptions.IP_MULTICAST_LOOP);
    return impl.getOption(key(option));
  }

  static void set(DatagramSocketImpl impl, SocketOption<?> option, Object value) throws IOException {
    if (!SUPPORTED.contains(option)) throw new UnsupportedOperationException("Unsupported datagram option");
    if (!option.type().isInstance(value)) throw new IllegalArgumentException("Invalid socket option value");
    if (option == StandardSocketOptions.IP_MULTICAST_TTL) {
      int ttl = (Integer) value;
      if (ttl < 0 || ttl > 255) throw new IllegalArgumentException("Invalid multicast TTL");
      impl.setTimeToLive(ttl);
    } else if (option == StandardSocketOptions.IP_MULTICAST_LOOP) {
      impl.setOption(SocketOptions.IP_MULTICAST_LOOP, !(Boolean) value);
    } else if (option == StandardSocketOptions.IP_MULTICAST_IF) {
      impl.setOption(SocketOptions.IP_MULTICAST_IF2, value);
    } else {
      if (value instanceof Integer && (Integer) value < 0) throw new IllegalArgumentException("Negative buffer size");
      impl.setOption(key(option), value);
    }
  }

  // The retained SDK otherwise substitutes its default IPv4 wildcard for ::.
  static boolean normalizeWildcard(InetAddress address) {
    return address instanceof Inet4Address && address.isAnyLocalAddress();
  }

  private static native void checkGroupRoute(InetAddress address, int port) throws SocketException;

  static int checkedPort(InetSocketAddress address) throws SocketException {
    if (address.getPort() == 0) throw new SocketException("Cannot connect to port zero");
    InetAddress peer = address.getAddress();
    if (peer instanceof Inet6Address && peer.isMulticastAddress()) checkGroupRoute(peer, address.getPort());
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
