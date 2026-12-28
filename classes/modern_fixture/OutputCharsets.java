package classes.modern_test;

import java.io.*;
import java.lang.reflect.Modifier;
import java.nio.charset.*;
import java.util.Arrays;
import java.util.Formatter;
import java.util.Locale;

import static java.nio.charset.StandardCharsets.*;

public final class OutputCharsets {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  private static void bytes(ByteArrayOutputStream out, int... expected) {
    byte[] result = out.toByteArray();
    check(result.length == expected.length);
    for (int i = 0; i < result.length; i++) check((result[i] & 255) == expected[i]);
  }

  private static void signatures() throws Exception {
    check(ByteArrayOutputStream.class.getMethod("toString", Charset.class).getModifiers()
        == (Modifier.PUBLIC | Modifier.SYNCHRONIZED));
    for (Class<?> owner : new Class<?>[]{ByteArrayOutputStream.class, PrintStream.class}) {
      var write = owner.getDeclaredMethod("writeBytes", byte[].class);
      check(write.getModifiers() == Modifier.PUBLIC && write.getReturnType() == void.class);
      check(write.getExceptionTypes().length == 0);
    }
    check(Arrays.equals(PrintStream.class.getDeclaredMethod("write", byte[].class).getExceptionTypes(),
        new Class<?>[]{IOException.class}));
    check(PrintStream.class.getMethod("charset").getReturnType() == Charset.class);
    for (Class<?> owner : new Class<?>[]{PrintStream.class, PrintWriter.class, Formatter.class}) {
      boolean formatter = owner == Formatter.class;
      var stream = formatter ? owner.getConstructor(OutputStream.class, Charset.class, Locale.class)
          : owner.getConstructor(OutputStream.class, boolean.class, Charset.class);
      check(stream.getExceptionTypes().length == 0);
      for (Class<?> file : new Class<?>[]{String.class, File.class}) {
        var ctor = formatter ? owner.getConstructor(file, Charset.class, Locale.class)
            : owner.getConstructor(file, Charset.class);
        check(Arrays.equals(ctor.getExceptionTypes(), new Class<?>[]{IOException.class}));
      }
    }
    System.out.println("signatures|synchronized|virtual|exceptions");
  }

  private static final class Capture extends ByteArrayOutputStream {
    int calls;
    byte[] last;
    public void write(byte[] b) { throw new AssertionError(); }
    public void write(byte[] b, int off, int len) {
      check(off == 0 && len == b.length);
      calls++;
      last = b;
      super.write(b, off, len);
    }
  }

  private static final class TracingPrint extends PrintStream {
    int calls;
    byte[] last;
    TracingPrint(OutputStream out) { super(out, true, UTF_16BE); }
    public void write(byte[] b) { throw new AssertionError(); }
    public void write(byte[] b, int off, int len) {
      check(off == 0 && len == b.length);
      calls++;
      last = b;
      super.write(b, off, len);
    }
  }

  private static final class Sink extends ByteArrayOutputStream {
    int flushes;
    public void flush() { flushes++; }
  }

  private static void bulk() {
    byte[] payload = {65, (byte) 0xc3, 40, (byte) 0x80};
    byte[] empty = {};
    Capture b = new Capture();
    b.writeBytes(payload);
    check(b.calls == 1 && b.last == payload);
    b.writeBytes(empty);
    check(b.calls == 2 && b.last == empty);
    try { b.writeBytes(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    check(b.calls == 2);
    check(b.toString(UTF_8).equals("A\ufffd(\ufffd"));
    check(b.toString(ISO_8859_1).equals("A\u00c3(\u0080"));
    b.reset();
    b.writeBytes(new byte[]{0x00, 0x41, 0x42});
    check(b.toString(UTF_16BE).equals("A\ufffd"));
    b.reset();
    check(b.toString(UTF_8).isEmpty());
    try { b.toString((Charset)null); throw new AssertionError(); } catch (NullPointerException expected) {}
    System.out.println("bytes|virtual|empty|reset|malformed|bounded");

    Sink sink = new Sink();
    TracingPrint ps = new TracingPrint(sink);
    ps.writeBytes(payload);
    check(ps.calls == 1 && ps.last == payload && sink.flushes == 1);
    ps.writeBytes(empty);
    check(ps.calls == 2 && ps.last == empty && sink.flushes == 2);
    try { ps.writeBytes(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    check(ps.calls == 2 && Arrays.equals(sink.toByteArray(), payload));
    ps.close();
    ps.writeBytes(payload);
    check(ps.checkError() && ps.charset() == UTF_16BE);
    System.out.println("raw|dispatch|autoflush|closed");
  }

  private static void encoding() throws Exception {
    Sink sink = new Sink();
    Charset alias = Charset.forName("UTF8");
    PrintStream ps = new PrintStream(sink, false, alias);
    check(ps.charset() == alias);
    ps.print("\ud83d");
    ps.print("\ude80");
    ps.print('\u00e9');
    ps.writeBytes(new byte[]{0, (byte) 0xff});
    bytes(sink, 240, 159, 154, 128, 195, 169, 0, 255);
    check(sink.flushes == 0);
    ps.close();
    check(ps.charset() == alias && sink.flushes == 1);
    System.out.println("stream|alias|split-surrogate|encoded-and-raw|no-autoflush");

    sink.reset();
    PrintWriter writer = new PrintWriter(sink, true, US_ASCII);
    writer.print("A\u00e9");
    check(sink.size() == 0);
    writer.printf(Locale.ROOT, "%s", "B");
    bytes(sink, 65, 63, 66);
    writer.print('\ud800');
    writer.close();
    bytes(sink, 65, 63, 66, 63);
    writer.print("ignored");
    check(writer.checkError());
    System.out.println("writer|buffered|printf-flush|unmappable|malformed|closed");

    sink.reset();
    Formatter formatter = new Formatter(sink, UTF_16LE, Locale.GERMANY);
    check(formatter.locale() == Locale.GERMANY && formatter.out() instanceof BufferedWriter);
    formatter.format("%s %.1f", "\u00e9", 1.5);
    check(sink.size() == 0);
    formatter.flush();
    bytes(sink, 233, 0, 32, 0, 49, 0, 44, 0, 53, 0);
    check(formatter.ioException() == null);
    formatter.close();
    System.out.println("formatter|buffered|locale|flush|utf16le");
  }

  // A registered charset lookup cannot recover this object.
  private static final class LocalCharset extends Charset {
    LocalCharset() { super("X-Doppio-Test-Encoding", null); }
    public boolean contains(Charset cs) { return cs == this; }
    public CharsetDecoder newDecoder() { return ISO_8859_1.newDecoder(); }
    public CharsetEncoder newEncoder() { return ISO_8859_1.newEncoder(); }
  }

  private static void custom() throws Exception {
    Charset cs = new LocalCharset();
    ByteArrayOutputStream sink = new ByteArrayOutputStream();
    try (PrintStream ps = new PrintStream(sink, false, cs)) {
      check(ps.charset() == cs);
      ps.print('\u00e9');
    }
    try (PrintWriter pw = new PrintWriter(sink, false, cs)) { pw.print('\u00e9'); }
    try (Formatter f = new Formatter(sink, cs, null)) {
      check(f.locale() == null);
      f.format("%s", "\u00e9");
    }
    bytes(sink, 233, 233, 233);
    check(sink.toString(cs).equals("\u00e9\u00e9\u00e9"));
    System.out.println("custom|unregistered|identity|encode|decode|null-locale");
  }

  private static void wrapped() throws Exception {
    ByteArrayOutputStream sink = new ByteArrayOutputStream();
    PrintStream inner = new PrintStream(sink, false, "UTF-16BE");
    check(inner.charset().equals(UTF_16BE));
    PrintStream nested = new PrintStream(inner);
    check(nested.charset() == inner.charset());
    nested.print("A");
    PrintWriter writer = new PrintWriter(inner);
    writer.print("B");
    writer.flush();
    OutputStreamWriter plain = new OutputStreamWriter(inner);
    plain.write("C");
    plain.flush();
    Formatter fmt = new Formatter((OutputStream)inner);
    fmt.format("D");
    fmt.flush();
    PrintStream explicit = new PrintStream(inner, true, US_ASCII);
    explicit.print("E");
    bytes(sink, 0, 65, 0, 66, 0, 67, 0, 68, 69);
    check(new PrintStream(sink).charset().equals(Charset.defaultCharset()));
    check(System.out.charset() != null && System.err.charset() != null);
    System.out.println("wrap|legacy-name|stream|writer|formatter|override|default");
  }

  private static void failures() throws Exception {
    ByteArrayOutputStream sink = new ByteArrayOutputStream();
    try { new PrintStream(sink, true, (Charset)null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { new PrintWriter(sink, true, null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { new Formatter(sink, (Charset)null, Locale.ROOT); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { new PrintStream(sink, true, "bad charset!"); throw new AssertionError(); }
    catch (UnsupportedEncodingException expected) {}
    try { new PrintWriter((OutputStream)null, true, UTF_8); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { new Formatter((OutputStream)null, UTF_8, Locale.ROOT); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    PrintStream lost = new PrintStream((OutputStream)null, false, UTF_8);
    lost.writeBytes(new byte[]{3});
    check(lost.checkError() && lost.charset() == UTF_8);
    System.out.println("errors|null-charset|invalid-name|null-stream");

    IOException failure = new IOException("broken");
    OutputStream broken = new OutputStream() {
      public void write(int b) throws IOException { throw failure; }
    };
    PrintStream ps = new PrintStream(broken, false, US_ASCII);
    PrintWriter pw = new PrintWriter(ps, true, UTF_8);
    pw.println("cannot write");
    check(pw.checkError() && ps.checkError());
    Formatter f = new Formatter(broken, UTF_8, null);
    f.format("cannot write");
    f.flush();
    check(f.ioException() == failure);
    System.out.println("errors|wrapped-checkError|formatter-ioException");
  }

  private static void closeFailure(boolean failOnWrite) throws Exception {
    StringBuilder events = new StringBuilder();
    IOException initial = new IOException("drain");
    IOException secondary = new IOException("close");
    OutputStream sink = new OutputStream() {
      public void write(int b) throws IOException {
        events.append('W');
        if (failOnWrite) throw initial;
      }
      public void flush() throws IOException {
        events.append('F');
        throw initial;
      }
      public void close() throws IOException {
        events.append('C');
        throw secondary;
      }
    };
    OutputStreamWriter writer = new OutputStreamWriter(sink, UTF_8);
    writer.write('x');
    try {
      writer.close();
      throw new AssertionError();
    } catch (IOException result) {
      check(result == initial);
      check(result.getSuppressed().length == 1 && result.getSuppressed()[0] == secondary);
    }
    check(events.toString().equals(failOnWrite ? "WC" : "WFC"));
  }

  public static void main(String[] args) throws Exception {
    signatures();
    bulk();
    encoding();
    custom();
    wrapped();
    failures();
    closeFailure(true);
    closeFailure(false);
    System.out.println("close|drain|flush|suppressed");
  }
}
