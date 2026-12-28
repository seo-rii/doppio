package classes.modern_test;

import java.io.*;
import java.nio.charset.Charset;
import java.util.Formatter;
import java.util.Locale;

import static java.nio.charset.StandardCharsets.*;

public final class OutputFiles {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  private static void contents(File target, int... expected) throws IOException {
    try (InputStream in = new FileInputStream(target)) {
      for (int value : expected) check(in.read() == value);
      check(in.read() == -1);
    }
  }

  private static void write(File file, boolean byName) throws IOException {
    String path = file.getPath();
    try (PrintStream ps = byName ? new PrintStream(path, UTF_16) : new PrintStream(file, UTF_16)) {
      check(ps.charset() == UTF_16);
      ps.print("Z\u00e9");
      ps.writeBytes(new byte[]{9});
      check(!ps.checkError());
    }
    contents(file, 0xfe, 0xff, 0, 90, 0, 233, 9);

    try (PrintWriter pw = byName ? new PrintWriter(path, ISO_8859_1) : new PrintWriter(file, ISO_8859_1)) {
      pw.print("A\u00e9");
    }
    contents(file, 65, 233);

    Locale locale = Locale.GERMANY;
    try (Formatter f = byName ? new Formatter(path, UTF_16BE, locale) : new Formatter(file, UTF_16BE, locale)) {
      f.format("%.1f", 1.5);
      check(f.ioException() == null);
    }
    contents(file, 0, 49, 0, 44, 0, 53);
    System.out.println(byName ? "path|bom|raw|truncate|close|locale" : "file|bom|raw|truncate|close|locale");
  }

  private static void beforeOpen(File file) throws IOException {
    String path = file.getPath();
    Charset missing = null;
    try { new PrintStream(file, missing); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { new PrintStream(path, missing); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { new PrintWriter(file, missing); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { new PrintWriter(path, missing); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { new Formatter(file, missing, null); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { new Formatter(path, missing, null); throw new AssertionError(); } catch (NullPointerException expected) {}
    contents(file, 0, 49, 0, 44, 0, 53);
    System.out.println("files|null-charset|no-truncation");
  }

  public static void main(String[] args) throws IOException {
    File target = new File("doppio-output-charset.dat");
    check(target.createNewFile());
    try {
      write(target, false);
      write(target, true);
      beforeOpen(target);
    } finally {
      check(target.delete());
    }
    File missing = new File(target, "absent.dat");
    try { new PrintStream(missing, UTF_8); throw new AssertionError(); } catch (FileNotFoundException expected) {}
    try { new PrintWriter(missing.getPath(), UTF_8); throw new AssertionError(); } catch (FileNotFoundException expected) {}
    try { new Formatter(missing, UTF_8, null); throw new AssertionError(); } catch (FileNotFoundException expected) {}
    check(!target.exists());
    System.out.println("files|missing-parent|FileNotFoundException");
  }
}
