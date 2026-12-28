package java.net;

import java.io.IOException;
import java.util.Collections;
import java.util.Objects;
import java.util.Set;

/** Dispatch through the actual per-socket provider, including user-supplied implementations. */
final class DoppioSockets {
  private static void check(SocketOption<?> option, boolean closed) throws SocketException {
    Objects.requireNonNull(option);
    if (closed) throw new SocketException("Socket is closed");
  }

  static <T> T getOption(Socket socket, SocketOption<T> option) throws IOException {
    check(option, socket.isClosed());
    return socket.getImpl().getOption(option);
  }

  static <T> Socket setOption(Socket socket, SocketOption<T> option, T value) throws IOException {
    check(option, socket.isClosed());
    socket.getImpl().setOption(option, value);
    return socket;
  }

  static <T> T getOption(ServerSocket socket, SocketOption<T> option) throws IOException {
    check(option, socket.isClosed());
    return socket.getImpl().getOption(option);
  }

  static <T> ServerSocket setOption(ServerSocket socket, SocketOption<T> option, T value) throws IOException {
    check(option, socket.isClosed());
    socket.getImpl().setOption(option, value);
    return socket;
  }

  static <T> T getOption(DatagramSocket socket, SocketOption<T> option) throws IOException {
    check(option, socket.isClosed());
    return socket.getImpl().getOption(option);
  }

  static <T> DatagramSocket setOption(DatagramSocket socket, SocketOption<T> option, T value) throws IOException {
    check(option, socket.isClosed());
    socket.getImpl().setOption(option, value);
    return socket;
  }

  static Set<SocketOption<?>> options(Object socket, Set<SocketOption<?>> cached) {
    if (cached != null) return cached;
    try {
      Set<SocketOption<?>> options;
      if (socket instanceof Socket) options = ((Socket)socket).getImpl().supportedOptions();
      else if (socket instanceof ServerSocket) options = ((ServerSocket)socket).getImpl().supportedOptions();
      else options = ((DatagramSocket)socket).getImpl().supportedOptions();
      return Collections.unmodifiableSet(options);
    } catch (IOException unavailable) {
      return Collections.emptySet();
    }
  }

  private static void checkGroup(DatagramSocket socket, SocketAddress address) throws SocketException {
    if (socket.isClosed()) throw new SocketException("Socket is closed");
    if (!(address instanceof InetSocketAddress)) throw new IllegalArgumentException("Unsupported address type");
    if (!((InetSocketAddress)address).getAddress().isMulticastAddress()) {
      throw new SocketException("Not a multicast address");
    }
  }

  static void joinGroup(DatagramSocket socket, SocketAddress group, NetworkInterface device) throws IOException {
    checkGroup(socket, group);
    socket.getImpl().joinGroup(group, device);
  }

  static void leaveGroup(DatagramSocket socket, SocketAddress group, NetworkInterface device) throws IOException {
    checkGroup(socket, group);
    socket.getImpl().leaveGroup(group, device);
  }
}
