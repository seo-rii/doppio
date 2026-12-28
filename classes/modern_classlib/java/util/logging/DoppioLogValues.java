package java.util.logging;

import java.io.*;
import java.time.Instant;
import java.util.*;
import java.util.function.BiFunction;
import java.util.function.Function;

/** Stateless operations shared by the retained logging classes. */
final class DoppioLogValues {
  private DoppioLogValues() {}

  static int threadId(long id) {
    if (id >= 0 && id <= Integer.MAX_VALUE) return (int) id;
    int hash = Long.hashCode(id);
    return hash < 0 ? hash : ~hash;
  }

  static long currentId(long id, int legacy) { return id == 0 ? legacy : id; }
  static int adjustment(Instant time) { return time.getNano() % 1000000; }
  static Instant instant(long millis, int extra) { return Instant.ofEpochMilli(millis).plusNanos(extra); }

  // The retained handler can safely fall back to exclusive file creation
  // when the host has no native lock service. Keep other failures visible.
  static java.nio.channels.FileLock tryLock(java.nio.channels.FileChannel channel) throws IOException {
    try {
      return channel.tryLock();
    } catch (UnsatisfiedLinkError unavailable) {
      throw new IOException("Native file locking unavailable", unavailable);
    }
  }

  static int checkedLimit(long limit) {
    if (limit < 0) throw new IllegalArgumentException("Negative limit");
    return (int) Math.min(limit, Integer.MAX_VALUE);
  }

  static boolean rotate(int legacyLimit, long limit, int written, long count) {
    long size = count + Integer.toUnsignedLong(written - (int) count);
    long target = limit == 0 ? legacyLimit : limit;
    return target > 0 && size >= target;
  }

  static List<Runnable> add(List<Runnable> before, Runnable listener) {
    Objects.requireNonNull(listener);
    List<Runnable> next = before == null ? new ArrayList<>() : new ArrayList<>(before);
    for (Runnable present : next) if (present == listener) return before;
    next.add(listener);
    return next;
  }

  static List<Runnable> remove(List<Runnable> before, Runnable listener) {
    Objects.requireNonNull(listener);
    if (before == null) return null;
    List<Runnable> next = new ArrayList<>(before.size());
    for (Runnable present : before) if (present != listener) next.add(present);
    return next;
  }

  static void notifyListeners(List<Runnable> listeners) {
    if (listeners == null) return;
    Throwable first = null;
    for (Runnable listener : listeners) {
      try {
        listener.run();
      } catch (RuntimeException | Error failure) {
        if (first == null) first = failure;
        else if (failure != first) first.addSuppressed(failure);
      }
    }
    if (first instanceof RuntimeException) throw (RuntimeException) first;
    if (first != null) throw (Error) first;
  }

  static Properties update(Properties previous, Function<String,BiFunction<String,String,String>> mapper)
      throws IOException {
    String file = System.getProperty("java.util.logging.config.file");
    if (file == null) {
      File home = new File(System.getProperty("java.home"));
      File config = new File(home, "conf/logging.properties");
      if (!config.isFile()) config = new File(home, "lib/logging.properties");
      file = config.getPath();
    }
    try (InputStream input = new BufferedInputStream(new FileInputStream(file))) {
      return update(previous, input, mapper);
    }
  }

  static Properties update(Properties previous, InputStream input, Function<String,BiFunction<String,String,String>> mapper)
      throws IOException {
    Properties next = new Properties();
    next.load(input);
    if (mapper == null) return next;
    Set<String> names = new TreeSet<>(previous.stringPropertyNames());
    names.addAll(next.stringPropertyNames());
    for (String key : names) {
      String merged = mapper.apply(key).apply(previous.getProperty(key), next.getProperty(key));
      if (merged == null) next.remove(key);
      else next.setProperty(key, merged);
    }
    return next;
  }
}
