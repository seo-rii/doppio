package java.lang;

import java.util.Objects;
import java.util.ResourceBundle;

final class DoppioSystem {
  private DoppioSystem() {}

  private static native Class<?> loggerCaller();

  static Object getLogger(String name) {
    Objects.requireNonNull(name);
    return System$LoggerFinder.getLoggerFinder().getLogger(name, loggerCaller().getModule());
  }

  static Object getLogger(String name, ResourceBundle bundle) {
    Objects.requireNonNull(bundle);
    Objects.requireNonNull(name);
    return System$LoggerFinder.getLoggerFinder().getLocalizedLogger(name, bundle, loggerCaller().getModule());
  }
}
