package classes.modern_test;

import java.io.*;
import java.nio.channels.Channels;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.regex.*;

public class UtilScanner {
  static String failure(Runnable task) {
    try { task.run(); return "accepted"; }
    catch (RuntimeException e) { return e.getClass().getSimpleName(); }
  }
  public static void main(String... args) throws Exception {
    var charset = StandardCharsets.UTF_16LE;
    byte[] bytes = "東京 105 café".getBytes(charset);
    var file = Files.createTempFile("scan", ".txt");
    try {
      Files.write(file, bytes);
      for (var scanner : new Scanner[]{new Scanner(file, charset), new Scanner(file.toFile(), charset),
          new Scanner(new ByteArrayInputStream(bytes), charset),
          new Scanner(Channels.newChannel(new ByteArrayInputStream(bytes)), charset)}) {
        try (var stream = scanner.tokens()) {
          System.out.println("tokens=" + Arrays.toString(stream.toArray()));
        }
        if (!failure(scanner::next).equals("IllegalStateException")) throw new AssertionError();
      }
    } finally {
      Files.delete(file);
    }
    try (var s = new Scanner("a:11,b:24;tail")) {
      var matches = s.findAll(Pattern.compile("([a-z]):([0-9]+)"));
      System.out.println("capture=" + Arrays.toString(matches.map(m -> m.group(1) + "@" + m.start(2)).toArray()));
    }
    try (var s = new Scanner("abc")) {
      var empty = s.findAll("").limit(8).mapToInt(MatchResult::start).toArray();
      System.out.println("zero=" + Arrays.toString(empty));
    }
    try (var s = new Scanner("first second third")) {
      var it = s.tokens().iterator();
      System.out.println("interleave=" + it.next() + "/" + s.next() + "/" + failure(it::next));
    }
    Scanner closed = new Scanner("x"); closed.close();
    System.out.println("closed=" + failure(closed::tokens) + "/" + failure(() -> closed.findAll("x")));
    try (var s = new Scanner("A\uD83D\uDE00B")) {
      System.out.println("units=" + Arrays.toString(s.findAll("").limit(8).mapToInt(MatchResult::start).toArray()));
    }
    for (boolean tokens : new boolean[]{true, false}) {
      try (var s = new Scanner("a b c")) {
        var it = (tokens ? s.tokens() : s.findAll(".")).iterator();
        it.next();
        String match = failure(s::match);
        s.useRadix(s.radix()).useLocale(s.locale());
        String unchanged = failure(it::next);
        s.findAll(".").findFirst();
        String competing = failure(it::next);
        s.useDelimiter(",");
        System.out.println("mutation=" + match + "/" + unchanged + "/" + competing + "/" + failure(it::next));
      }
      try (var s = new Scanner("a b c")) {
        var stream = tokens ? s.tokens() : s.findAll(".");
        System.out.println("callback=" + failure(() -> stream.limit(1).forEach(x -> s.useRadix(8))));
      }
    }
    try (var s = new Scanner("a b c")) {
      var it = s.tokens().iterator();
      it.next();
      s.reset();
      System.out.println("reset=" + failure(it::next));
    }
    System.out.println("null=" + failure(() -> closed.findAll((Pattern) null)) + "/"
        + failure(() -> closed.findAll((String) null)));
  }
}
