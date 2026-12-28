package classes.modern_test;

import java.io.*;
import java.lang.reflect.Modifier;
import java.net.*;
import java.util.*;

@SuppressWarnings({"deprecation","removal"})
public final class SocketProviders {
  static final SocketOption<Integer> LIMIT = new SocketOption<>() {
    public String name() { return "LIMIT"; }
    public Class<Integer> type() { return Integer.class; }
  };
  interface Task { void run() throws Exception; }
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }
  static void error(Class<?> type, Task task) throws Exception {
    try { task.run(); throw new AssertionError("missing " + type); }
    catch (Exception ex) { if (ex.getClass() != type) throw ex; }
  }

  static class StreamProvider extends SocketImpl {
    int created, closed;
    protected void create(boolean stream) { check(stream); created++; }
    protected void connect(String host,int port) { throw new AssertionError(); }
    protected void connect(InetAddress host,int port) { throw new AssertionError(); }
    protected void connect(SocketAddress host,int timeout) { throw new AssertionError(); }
    protected void bind(InetAddress host,int port) { throw new AssertionError(); }
    protected void listen(int backlog) { throw new AssertionError(); }
    protected void accept(SocketImpl socket) { throw new AssertionError(); }
    protected InputStream getInputStream() { throw new AssertionError(); }
    protected OutputStream getOutputStream() { throw new AssertionError(); }
    protected int available() { throw new AssertionError(); }
    protected void close() { closed++; }
    protected void sendUrgentData(int value) { throw new AssertionError(); }
    public void setOption(int id,Object value) { throw new AssertionError(); }
    public Object getOption(int id) { throw new AssertionError(); }
  }
  static class Provider extends StreamProvider {
    int value, gets, sets;
    protected Set<SocketOption<?>> supportedOptions() { return Collections.singleton(LIMIT); }
    protected <T> T getOption(SocketOption<T> option) throws IOException {
      if (option != LIMIT) return super.getOption(option);
      gets++; return option.type().cast(value);
    }
    protected <T> void setOption(SocketOption<T> option,T v) throws IOException {
      if (option != LIMIT) { super.setOption(option,v); return; }
      if ((Integer)v < 0) throw new IOException("negative");
      sets++; value = (Integer)v;
    }
  }

  static class Client extends Socket { Client(SocketImpl impl) throws SocketException { super(impl); } }
  static class Listener extends ServerSocket { Listener(SocketImpl impl) { super(impl); } }
  static class Datagram extends DatagramSocket { Datagram(DatagramSocketImpl impl) { super(impl); } }

  static class PacketProvider extends DatagramSocketImpl {
    int joins, leaves, value;
    SocketAddress joined;
    protected void create() {}
    protected void bind(int port, InetAddress local) { throw new AssertionError(); }
    protected void send(DatagramPacket packet) { throw new AssertionError(); }
    protected int peek(InetAddress address) { throw new AssertionError(); }
    protected int peekData(DatagramPacket packet) { throw new AssertionError(); }
    protected void receive(DatagramPacket packet) { throw new AssertionError(); }
    protected void setTTL(byte value) { throw new AssertionError(); }
    protected byte getTTL() { throw new AssertionError(); }
    protected void setTimeToLive(int value) { throw new AssertionError(); }
    protected int getTimeToLive() { throw new AssertionError(); }
    protected void join(InetAddress address) { throw new AssertionError(); }
    protected void leave(InetAddress address) { throw new AssertionError(); }
    protected void joinGroup(SocketAddress address,NetworkInterface network) {
      check(network == null); joined = address; joins++;
    }
    protected void leaveGroup(SocketAddress address,NetworkInterface network) {
      check(address.equals(joined) && network == null); leaves++;
    }
    protected void close() {}
    public void setOption(int id,Object value) { throw new AssertionError(); }
    public Object getOption(int id) { throw new AssertionError(); }
    protected Set<SocketOption<?>> supportedOptions() { return Collections.singleton(LIMIT); }
    protected <T> T getOption(SocketOption<T> option) throws IOException {
      if (option != LIMIT) return super.getOption(option);
      return option.type().cast(value);
    }
    protected <T> void setOption(SocketOption<T> option,T v) throws IOException {
      if (option != LIMIT) { super.setOption(option,v); return; }
      value = (Integer)v;
    }
  }

  public static void main(String[] args) throws Exception {
    SocketOption<Boolean> reuse = StandardSocketOptions.SO_REUSEPORT;
    check(reuse.type() == Boolean.class && reuse.name().equals("SO_REUSEPORT"));
    check(SocketOptions.class.getField("SO_REUSEPORT").getInt(null) == 14);
    check(SocketImpl.class.getField("SO_REUSEPORT").getDeclaringClass() == SocketOptions.class);
    check(DatagramSocketImpl.class.getField("SO_REUSEPORT").getInt(null) == 14);
    check(StandardProtocolFamily.valueOf("UNIX") == StandardProtocolFamily.UNIX);
    check(StandardProtocolFamily.class.getMethod("name").getDeclaringClass() == Enum.class);
    check(Modifier.isFinal(StandardProtocolFamily.class.getMethod("name").getModifiers()));
    System.out.println("fields=" + reuse + "/" + Arrays.toString(StandardProtocolFamily.values()));

    IOException cause = new IOException("cause");
    check(new SocketException(cause).getCause() == cause);
    SocketException message = new SocketException("message",cause);
    check(message.getCause() == cause && message.getMessage().equals("message"));
    error(NullPointerException.class, () -> new Listener(null));
    System.out.println("exception=" + new SocketException(cause).getMessage());

    Provider client = new Provider(), server = new Provider();
    Client c = new Client(client);
    Listener s = new Listener(server);
    try (c; s; Client base = new Client(new StreamProvider())) {
      check(base.supportedOptions().isEmpty());
      error(UnsupportedOperationException.class, () -> base.getOption(StandardSocketOptions.SO_KEEPALIVE));
      error(UnsupportedOperationException.class, () -> base.setOption(StandardSocketOptions.SO_KEEPALIVE,true));
      check(c.supportedOptions().equals(Collections.singleton(LIMIT)) && c.supportedOptions() == c.supportedOptions());
      check(s.supportedOptions().equals(c.supportedOptions()));
      error(UnsupportedOperationException.class, () -> c.supportedOptions().clear());
      check(c.setOption(LIMIT,3) == c && c.getOption(LIMIT) == 3);
      check(s.setOption(LIMIT,4) == s && s.getOption(LIMIT) == 4);
      check(client.sets == 1 && client.gets == 1 && server.sets == 1 && server.gets == 1);
      error(IOException.class, () -> s.setOption(LIMIT,-1));
      error(UnsupportedOperationException.class, () -> c.setOption(reuse,false));
      error(NullPointerException.class, () -> c.getOption(null));
      System.out.println("streams=" + client.value + "/" + server.value + ",independent,immutable");
    }
    check(client.created == 1 && server.created == 1 && client.closed == 1 && server.closed == 1);
    error(SocketException.class, () -> c.getOption(LIMIT));
    error(SocketException.class, () -> s.setOption(LIMIT,2));
    error(NullPointerException.class, () -> c.getOption(null));
    check(c.supportedOptions().contains(LIMIT) && s.supportedOptions().contains(LIMIT));
    System.out.println("providers=created,closed,cached");

    PacketProvider packets = new PacketProvider();
    Datagram d = new Datagram(packets);
    InetSocketAddress group = new InetSocketAddress(InetAddress.getByAddress(new byte[]{(byte)239,1,1,1}),99);
    try (d) {
      check(d.supportedOptions().contains(LIMIT));
      check(d.setOption(LIMIT,5) == d && d.getOption(LIMIT) == 5);
      error(UnsupportedOperationException.class, () -> d.getOption(StandardSocketOptions.SO_RCVBUF));
      error(UnsupportedOperationException.class, () -> d.setOption(StandardSocketOptions.SO_RCVBUF,4096));
      error(IllegalArgumentException.class, () -> d.joinGroup(null,null));
      error(SocketException.class, () -> d.leaveGroup(new InetSocketAddress(99),null));
      d.joinGroup(group,null);
      d.leaveGroup(group,null);
      check(group.equals(packets.joined));
    }
    error(SocketException.class, () -> d.joinGroup(group,null));
    error(SocketException.class, () -> d.getOption(LIMIT));
    System.out.println("datagram=" + packets.value + "/" + packets.joins + "/" + packets.leaves);
  }
}
