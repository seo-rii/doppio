package classes.modern_test;

import java.time.Duration;
import java.time.temporal.ChronoUnit;
import java.lang.reflect.Modifier;
import java.util.concurrent.TimeUnit;

public final class UnitConversions {
  private static final long[] scales = {1L, 1000L, 1000000L, 1000000000L,
      60000000000L, 3600000000000L, 86400000000000L};

  private static void require(boolean ok) { if (!ok) throw new AssertionError(); }

  private static long direct(TimeUnit from, long value, TimeUnit to) {
    switch (to) {
      case NANOSECONDS: return from.toNanos(value);
      case MICROSECONDS: return from.toMicros(value);
      case MILLISECONDS: return from.toMillis(value);
      case SECONDS: return from.toSeconds(value);
      case MINUTES: return from.toMinutes(value);
      case HOURS: return from.toHours(value);
      case DAYS: return from.toDays(value);
      default: throw new AssertionError(to);
    }
  }

  private static void identity() {
    TimeUnit[] units = TimeUnit.values();
    require(TimeUnit.class.isEnum());
    require(!Modifier.isAbstract(TimeUnit.class.getModifiers()));
    require(Modifier.isFinal(TimeUnit.class.getModifiers()));
    require(TimeUnit.class.getDeclaredConstructors().length == 1);
    require(TimeUnit.class.getDeclaredClasses().length == 0);
    require(units.length == 7);
    for (int i = 0; i < units.length; i++) {
      TimeUnit unit = units[i];
      require(unit.ordinal() == i && unit.getClass() == TimeUnit.class);
      require(unit.getDeclaringClass() == TimeUnit.class && TimeUnit.valueOf(unit.name()) == unit);
      require(unit.toNanos(1) == scales[i]);
      require(TimeUnit.of(unit.toChronoUnit()) == unit);
    }
    units[0] = null;
    require(TimeUnit.values()[0] == TimeUnit.NANOSECONDS);
    System.out.println("identity=enum|final|constants|ordinals|chrono|copies");
  }

  private static void scaling() {
    long digest = 0;
    for (TimeUnit source : TimeUnit.values()) for (TimeUnit target : TimeUnit.values()) {
      long from = scales[source.ordinal()], to = scales[target.ordinal()];
      long ratio = Math.max(from, to) / Math.min(from, to);
      long edge = Long.MAX_VALUE / ratio;
      for (long n : new long[]{0, 1, -1, ratio, -ratio, ratio-1, 1-ratio, ratio+1, -1-ratio,
          edge, -edge, edge-1, 1-edge, edge+1, -1-edge, Long.MAX_VALUE, Long.MIN_VALUE}) {
        long result = target.convert(n, source);
        require(direct(source, n, target) == result);
        if (from == to) require(result == n);
        if (from < to) require(result == n / ratio);
        if (from > to && n > edge) require(result == Long.MAX_VALUE);
        if (from > to && n < -edge) require(result == Long.MIN_VALUE);
        digest = 31 * digest + result;
      }
    }
    System.out.println("scales=" + digest);
  }

  private static void durations() {
    long digest = 0;
    for (TimeUnit unit : TimeUnit.values()) {
      for (Duration duration : new Duration[]{Duration.ZERO, Duration.ofNanos(-1),
          Duration.ofNanos(999999), Duration.ofSeconds(-86401, 1),
          Duration.ofSeconds(Long.MAX_VALUE, 999999999), Duration.ofSeconds(Long.MIN_VALUE)}) {
        digest = 31 * digest + unit.convert(duration);
      }
    }
    System.out.println("duration=" + digest);
  }

  private static void exceptions() {
    try { TimeUnit.SECONDS.convert(1, null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { TimeUnit.SECONDS.convert(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { TimeUnit.of(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    try { TimeUnit.of(ChronoUnit.MONTHS); throw new AssertionError(); }
    catch (IllegalArgumentException expected) {}
    System.out.println("errors=null|unsupported");
  }

  private static void timeouts() throws InterruptedException {
    Object lock = new Object();
    Thread current = Thread.currentThread();
    for (TimeUnit unit : TimeUnit.values()) {
      current.interrupt();
      unit.timedJoin(null, 0);
      unit.timedWait(null, -1);
      unit.sleep(Long.MIN_VALUE);
      require(Thread.interrupted());
      try { unit.timedWait(lock, 1); throw new AssertionError(); }
      catch (IllegalMonitorStateException expected) {}
      unit.timedJoin(new Thread(), 1);
    }
    for (TimeUnit unit : new TimeUnit[]{TimeUnit.NANOSECONDS, TimeUnit.MICROSECONDS, TimeUnit.MILLISECONDS}) {
      current.interrupt();
      try { unit.sleep(1); throw new AssertionError(); }
      catch (InterruptedException expected) { require(!current.isInterrupted()); }
      current.interrupt();
      synchronized (lock) {
        try { unit.timedWait(lock, 1); throw new AssertionError(); }
        catch (InterruptedException expected) { require(!current.isInterrupted()); }
      }
      current.interrupt();
      try { unit.timedJoin(current, 1); throw new AssertionError(); }
      catch (InterruptedException expected) { require(!current.isInterrupted()); }
    }
    System.out.println("timeouts=nonpositive|monitor|join|submillisecond|interrupt");
  }

  public static void main(String[] args) throws Exception {
    identity();
    scaling();
    durations();
    exceptions();
    timeouts();
  }
}
