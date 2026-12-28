package classes.modern_test;

import java.io.*;
import java.time.Instant;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.logging.*;

@SuppressWarnings("deprecation")
public class UtilLogging {
  static class Sink extends Handler {
    final List<LogRecord> received = new ArrayList<>();
    public void publish(LogRecord entry) { received.add(entry); }
    public void flush() {}
    public void close() {}
  }
  static class Words extends ListResourceBundle {
    public Object[][] getContents() { return new Object[][]{{"key", "value"}}; }
  }
  static ByteArrayInputStream config(String text) {
    return new ByteArrayInputStream(text.getBytes(StandardCharsets.ISO_8859_1));
  }
  public static void main(String... args) throws Exception {
    LogRecord record = new LogRecord(Level.INFO, "hello");
    var time = Instant.ofEpochSecond(-3, 987654321);
    record.setInstant(time);
    System.out.println("time=" + record.getInstant().equals(time) + "/" + record.getMillis());
    record.setMillis(-50);
    System.out.println("millis=" + record.getInstant().getNano() + "/" + record.getInstant().getEpochSecond());
    for (long n : new long[]{7, -8, 4294967296L, Long.MAX_VALUE, 922300023233L}) {
      System.out.println("id=" + (record.setLongThreadID(n) == record) + "/" + record.getLongThreadID()
          + "/" + record.getThreadID());
    }
    record.setThreadID(-21);
    System.out.println("legacy=" + record.getLongThreadID());

    var manager = LogManager.getLogManager();
    int[] visits = new int[1];
    Runnable listener = () -> visits[0]++;
    manager.addConfigurationListener(listener).addConfigurationListener(listener);
    manager.readConfiguration(config("left=a\nright=b\n"));
    manager.updateConfiguration(config("right=c\nmore=d\n"), key -> (old, next) ->
        old == null ? next : next == null ? old : old + next);
    System.out.println("update=" + visits[0] + "/" + manager.getProperty("left") + "/"
        + manager.getProperty("right") + "/" + manager.getProperty("more"));
    manager.removeConfigurationListener(listener);
    var file = Files.createTempFile("logging", ".properties");
    String property = "java.util.logging.config.file";
    String previous = System.getProperty(property);
    try {
      Files.write(file, "one=x\n".getBytes(StandardCharsets.UTF_8));
      System.setProperty(property, file.toString());
      manager.updateConfiguration(null);
      System.out.println("file=" + visits[0] + "/" + manager.getProperty("one") + "/" + manager.getProperty("left"));
    } finally {
      if (previous == null) System.clearProperty(property); else System.setProperty(property, previous);
      Files.delete(file);
    }

    var logger = Logger.getLogger("fixture.logging");
    logger.setUseParentHandlers(false);
    logger.setLevel(Level.INFO);
    var sink = new Sink();
    logger.addHandler(sink);
    var words = new Words();
    var thrown = new IOException("cause");
    logger.logrb(Level.INFO, words, "key", 3, "text");
    logger.logrb(Level.WARNING, words, "oops", thrown);
    logger.logrb(Level.FINE, words, "ignored", thrown);
    var one = sink.received.get(0);
    System.out.println("bundle=" + sink.received.size() + "/" + (one.getResourceBundle() == words)
        + "/" + one.getMessage() + "/" + Arrays.toString(one.getParameters())
        + "/" + (sink.received.get(1).getThrown() == thrown));

    var folder = Files.createTempDirectory("file-handler");
    try {
      String pattern = folder.resolve("audit%g.log").toString();
      for (long limit : new long[]{1L, 4294967297L}) {
        var handler = new FileHandler(pattern, limit, 2, false);
        try {
          handler.setFormatter(new SimpleFormatter());
          handler.publish(new LogRecord(Level.WARNING, "written"));
        } finally {
          handler.close();
        }
        var first = folder.resolve("audit0.log");
        var second = folder.resolve("audit1.log");
        System.out.println("limit=" + Files.exists(first) + "/" + Files.exists(second));
        Files.deleteIfExists(first);
        Files.deleteIfExists(second);
      }
    } finally {
      Files.deleteIfExists(folder);
    }
  }
}
