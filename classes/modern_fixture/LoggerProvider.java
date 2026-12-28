package classes.modern_test;

import java.lang.System.Logger;
import java.lang.System.LoggerFinder;
import java.util.ListResourceBundle;
import java.util.ResourceBundle;

public class LoggerProvider {
  private static Module caller;
  private static int created, lookups;
  private static ResourceBundle last;
  private static String message;

  public static final class Finder extends LoggerFinder {
    public Finder() { created++; }

    public Logger getLogger(String name, Module module) {
      lookups++;
      caller = module;
      return new Logger() {
        public String getName() { return name; }
        public boolean isLoggable(Level level) { return true; }
        public void log(Level level, ResourceBundle bundle, String text, Throwable thrown) {
          last = bundle;
          message = text + "/" + thrown.getMessage();
        }
        public void log(Level level, ResourceBundle bundle, String text, Object... args) {
          last = bundle;
          message = args == null ? text : text + "/" + args[0];
        }
      };
    }
  }

  static void require(boolean test) { if (!test) throw new AssertionError(); }

  public static void main(String[] args) throws Exception {
    LoggerFinder finder = LoggerFinder.getLoggerFinder();
    require(finder.getClass() == Finder.class && created == 1);
    Logger logger = System.getLogger("service");
    require(logger.getName().equals("service") && caller == LoggerProvider.class.getModule());
    logger.log(Logger.Level.INFO, "normal");
    require(last == null && "normal".equals(message));
    System.out.println("service|provider|caller|direct");

    ResourceBundle bundle = new ListResourceBundle() {
      protected Object[][] getContents() { return new Object[0][0]; }
    };
    Logger localized = System.getLogger("service", bundle);
    localized.log(Logger.Level.INFO, "key", "argument");
    require(last == bundle && message.equals("key/argument"));
    localized.log(Logger.Level.ERROR, "failure", new Exception("expected"));
    require(last == bundle && message.equals("failure/expected"));
    localized.log(Logger.Level.INFO, (Object)"object");
    require(last == null && message.equals("object"));
    System.out.println("localized|format|throwable|object");

    Logger reflect = (Logger) System.class.getMethod("getLogger", String.class).invoke(null, "third");
    require(caller == LoggerProvider.class.getModule() && reflect.getName().equals("third"));
    require(lookups == 3 && created == 1 && LoggerFinder.getLoggerFinder() == finder);
    System.out.println("reflection|module|reuse");
  }
}
