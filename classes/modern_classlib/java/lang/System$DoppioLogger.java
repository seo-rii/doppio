package java.lang;

import java.util.Objects;
import java.util.ResourceBundle;
import java.util.logging.LogRecord;
import java.util.logging.Logger;

/** Bridge the system logger to the retained java.util.logging configuration. */
final class System$DoppioLogger implements System$Logger {
  private final Logger logger;

  System$DoppioLogger(String name) {
    logger = Logger.getLogger(name);
  }

  public String getName() {
    return logger.getName();
  }

  private static java.util.logging.Level translate(Level level) {
    switch (Objects.requireNonNull(level)) {
      case ALL: return java.util.logging.Level.ALL;
      case TRACE: return java.util.logging.Level.FINER;
      case DEBUG: return java.util.logging.Level.FINE;
      case INFO: return java.util.logging.Level.INFO;
      case WARNING: return java.util.logging.Level.WARNING;
      case ERROR: return java.util.logging.Level.SEVERE;
      case OFF: return java.util.logging.Level.OFF;
      default: throw new AssertionError(level);
    }
  }

  public boolean isLoggable(Level level) {
    return logger.isLoggable(translate(level));
  }

  public void log(Level level, ResourceBundle bundle, String message, Throwable thrown) {
    publish(level, bundle, message, thrown, null);
  }

  public void log(Level level, ResourceBundle bundle, String format, Object... params) {
    publish(level, bundle, format, null, params);
  }

  private void publish(Level level, ResourceBundle bundle, String text, Throwable thrown, Object[] params) {
    java.util.logging.Level severity = translate(level);
    if (!logger.isLoggable(severity)) return;
    LogRecord record = new LogRecord(severity, text);
    record.setLoggerName(logger.getName());
    record.setParameters(params);
    record.setThrown(thrown);
    if (bundle != null) {
      record.setResourceBundle(bundle);
      record.setResourceBundleName(bundle.getBaseBundleName());
    }
    logger.log(record);
  }
}
