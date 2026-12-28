package classes.modern_test;

import java.io.*;
import java.net.*;
import java.nio.channels.*;
import java.nio.channels.spi.*;
import java.nio.charset.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.*;

public final class NioOperations {
  static void check(boolean value) { if (!value) throw new AssertionError(); }
  static final class Key extends AbstractSelectionKey {
    int mask = OP_READ;
    public Selector selector() { return null; }
    public SelectableChannel channel() { return null; }
    public int readyOps() { return OP_READ; }
    public int interestOps() { return mask; }
    public SelectionKey interestOps(int value) { mask = value; return this; }
  }

  static final class Ready extends Selector {
    final Key key = new Key();
    final Set<SelectionKey> selected = new HashSet<>();
    boolean open = true;
    long timeout;
    public boolean isOpen() { return open; }
    public void close() { open = false; }
    public SelectorProvider provider() { return null; }
    public Set<SelectionKey> keys() { return Collections.singleton(key); }
    public Set<SelectionKey> selectedKeys() { return selected; }
    public int select(long t) {
      check(selected.isEmpty());
      selected.add(key);
      timeout = t;
      return 1;
    }
    public int select() { return select(0); }
    public int selectNow() { return select(-1); }
    public Selector wakeup() { return this; }
  }

  public static class Base extends SelectorProvider {
    public AbstractSelector openSelector() { throw new AssertionError(); }
    public DatagramChannel openDatagramChannel() { throw new AssertionError(); }
    public DatagramChannel openDatagramChannel(ProtocolFamily family) { throw new AssertionError(); }
    public SocketChannel openSocketChannel() { throw new AssertionError(); }
    public ServerSocketChannel openServerSocketChannel() { throw new AssertionError(); }
    public Pipe openPipe() { throw new AssertionError(); }
  }

  public static final class Custom extends Base {
    public SocketChannel openSocketChannel(ProtocolFamily family) throws IOException {
      throw new IOException("client-" + family.name());
    }
    public ServerSocketChannel openServerSocketChannel(ProtocolFamily family) throws IOException {
      throw new IOException("server-" + family.name());
    }
  }

  public static void main(String... args) throws Exception {
    System.setProperty("java.nio.channels.spi.SelectorProvider", Custom.class.getName());
    try { SocketChannel.open(StandardProtocolFamily.INET); throw new AssertionError(); }
    catch (IOException e) { check("client-INET".equals(e.getMessage())); }
    try { ServerSocketChannel.open(StandardProtocolFamily.INET6); throw new AssertionError(); }
    catch (IOException e) { check("server-INET6".equals(e.getMessage())); }
    try { SocketChannel.open((ProtocolFamily) null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { new Base().openServerSocketChannel(StandardProtocolFamily.INET); throw new AssertionError(); }
    catch (UnsupportedOperationException expected) {}
    try { new Base().openSocketChannel(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    check(DatagramChannel.class.getMethod("close").getDeclaringClass() == AbstractInterruptibleChannel.class);
    check(java.lang.reflect.Modifier.isFinal(DatagramChannel.class.getMethod("close").getModifiers()));
    System.out.println("family|client|server|provider|null|final-close");

    Ready ready = new Ready();
    Key key = ready.key;
    check(key.interestOpsOr(6) == 1 && key.mask == 7);
    check(key.interestOpsAnd(5) == 7 && key.mask == 5);
    ready.selected.add(key);
    List<SelectionKey> seen = new ArrayList<>();
    check(ready.selectNow(seen::add) == 1 && ready.timeout == -1 && ready.selected.isEmpty());
    check(ready.select(seen::add) == 1 && ready.timeout == 0);
    check(ready.select(seen::add, 5L) == 1 && ready.timeout == 5);
    check(seen.equals(Collections.nCopies(3, key)));
    try { ready.select(null, -1); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    try { ready.selectNow(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { ready.select(k -> ready.close()); throw new AssertionError(); }
    catch (ClosedSelectorException expected) {}
    System.out.println("selection|and|or|snapshot|timeout|closed");

    check(Charset.forName("UTF8", US_ASCII) == UTF_8);
    check(Charset.forName("bad name", ISO_8859_1) == ISO_8859_1);
    check(Charset.forName("x-no-such-encoding", null) == null);
    try { Charset.forName(null, UTF_8); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (Writer out = Channels.newWriter(Channels.newChannel(bytes), UTF_16LE)) {
      out.write("Aβ");
    }
    check(Arrays.equals(bytes.toByteArray(), new byte[]{65,0,(byte)178,3}));
    try (Reader in = Channels.newReader(Channels.newChannel(new ByteArrayInputStream(bytes.toByteArray())), UTF_16LE)) {
      check(in.read() == 65 && in.read() == 946 && in.read() == -1);
    }
    System.out.println("charset|fallback|alias|channel-reader|channel-writer");
  }
}
