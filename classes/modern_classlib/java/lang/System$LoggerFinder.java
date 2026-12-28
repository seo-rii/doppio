package java.lang;

import java.util.Iterator;
import java.util.Objects;
import java.util.ResourceBundle;
import java.util.ServiceLoader;
import java.util.ServiceConfigurationError;
import java.util.function.Supplier;

public abstract class System$LoggerFinder {
  protected System$LoggerFinder() {}

  public abstract System$Logger getLogger(String name, Module module);

  public System$Logger getLocalizedLogger(String name, ResourceBundle bundle, Module module) {
    return new Localized(getLogger(name, module), bundle);
  }

  private static volatile System$LoggerFinder current;
  private static boolean initializing;

  public static System$LoggerFinder getLoggerFinder() {
    System$LoggerFinder finder = current;
    if (finder != null) return finder;
    synchronized (System$LoggerFinder.class) {
      if (current != null) return current;
      // A provider may itself log while its constructor runs.
      if (initializing) return new Builtin();
      initializing = true;
      try {
        Iterator<System$LoggerFinder> providers = ServiceLoader.load(
            System$LoggerFinder.class, ClassLoader.getSystemClassLoader()).iterator();
        if (providers.hasNext()) current = providers.next();
      } catch (ServiceConfigurationError ignored) {
        // Fall back to the platform logger when the service cannot be loaded.
      } finally {
        initializing = false;
      }
      if (current == null) current = new Builtin();
      return current;
    }
  }

  private static final class Builtin extends System$LoggerFinder {
    public System$Logger getLogger(String name, Module module) {
      Objects.requireNonNull(module);
      return new System$DoppioLogger(Objects.requireNonNull(name));
    }
  }

  private static final class Localized implements System$Logger {
    private final System$Logger target;
    private final ResourceBundle bundle;

    Localized(System$Logger target, ResourceBundle bundle) {
      this.target = Objects.requireNonNull(target);
      this.bundle = bundle;
    }

    public String getName() { return target.getName(); }
    public boolean isLoggable(Level level) { return target.isLoggable(level); }
    public void log(Level level, String message) { target.log(level, bundle, message, (Object[]) null); }
    public void log(Level level, String format, Object... params) { target.log(level, bundle, format, params); }
    public void log(Level level, String message, Throwable thrown) { target.log(level, bundle, message, thrown); }
    public void log(Level level, Object value) { target.log(level, value); }
    public void log(Level level, Supplier<String> supplier) { target.log(level, supplier); }
    public void log(Level level, Supplier<String> supplier, Throwable thrown) { target.log(level, supplier, thrown); }

    public void log(Level level, ResourceBundle explicit, String message, Throwable thrown) {
      target.log(level, explicit, message, thrown);
    }

    public void log(Level level, ResourceBundle explicit, String format, Object... params) {
      target.log(level, explicit, format, params);
    }
  }
}
