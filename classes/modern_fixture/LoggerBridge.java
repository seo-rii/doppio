package classes.modern_test;

import java.lang.System.Logger;
import java.lang.System.LoggerFinder;
import java.util.ArrayList;
import java.util.List;
import java.util.ListResourceBundle;
import java.util.ResourceBundle;
import java.util.logging.Handler;
import java.util.logging.Level;
import java.util.logging.LogRecord;
import java.util.logging.SimpleFormatter;

public class LoggerBridge {
  static void require(boolean test) { if (!test) throw new AssertionError(); }

  public static void main(String[] args) {
    Module caller = LoggerBridge.class.getModule();
    LoggerFinder finder = LoggerFinder.getLoggerFinder();
    require(finder == LoggerFinder.getLoggerFinder());
    require(Logger.class.getDeclaringClass() == System.class);
    require(LoggerFinder.class.getDeclaringClass() == System.class);
    require(Logger.Level.class.getDeclaringClass() == Logger.class);
    require(finder.getLogger("other", caller).getName().equals("other"));
    try { finder.getLogger(null, caller); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { finder.getLogger("x", null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    System.out.println("finder|singleton|members|name|null");

    String name = "doppio.compat.logger";
    java.util.logging.Logger sink = java.util.logging.Logger.getLogger(name);
    sink.setUseParentHandlers(false);
    final List<LogRecord> records = new ArrayList<>();
    sink.addHandler(new Handler() {
      public void publish(LogRecord r) { records.add(r); }
      public void flush() {}
      public void close() {}
    });
    Logger direct = System.getLogger(name);
    sink.setLevel(Level.INFO);
    require(!direct.isLoggable(Logger.Level.DEBUG) && direct.isLoggable(Logger.Level.INFO));
    direct.log(Logger.Level.DEBUG, () -> { throw new AssertionError(); });
    require(records.isEmpty());
    sink.setLevel(Level.ALL);
    for (Logger.Level level : Logger.Level.values()) direct.log(level, "a");
    StringBuilder levels = new StringBuilder();
    for (LogRecord record : records) {
      require(name.equals(record.getLoggerName()));
      levels.append('|').append(record.getLevel().getName());
    }
    System.out.println("jul" + levels);

    records.clear();
    ResourceBundle bundle = new ListResourceBundle() {
      protected Object[][] getContents() { return new Object[][] {{"key","value/{0}"}}; }
    };
    Logger localized = System.getLogger(name, bundle);
    Throwable thrown = new IllegalStateException();
    localized.log(Logger.Level.INFO, "key", "formatted");
    localized.log(Logger.Level.ERROR, "key", thrown);
    localized.log(Logger.Level.INFO, () -> "from-supplier");
    localized.log(Logger.Level.INFO, (ResourceBundle)null, "key", 5);
    require(records.size() == 4 && records.get(0).getResourceBundle() == bundle);
    require(new SimpleFormatter().formatMessage(records.get(0)).equals("value/formatted"));
    require(records.get(1).getThrown() == thrown && records.get(1).getResourceBundle() == bundle);
    require(records.get(2).getResourceBundle() == null && records.get(2).getMessage().equals("from-supplier"));
    require(records.get(3).getResourceBundle() == null);
    System.out.println("localized|formatted|thrown|supplier|explicit");
  }
}
