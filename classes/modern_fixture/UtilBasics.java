package classes.modern_test;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.locks.*;
import java.util.random.RandomGenerator;
import java.util.spi.LocaleNameProvider;

public class UtilBasics {
  public static class Labels extends ListResourceBundle {
    protected Object[][] getContents() { return new Object[][]{{"language", "base"}}; }
  }
  public static final class Labels_fr extends ListResourceBundle {
    protected Object[][] getContents() { return new Object[][]{{"language", "fr"}}; }
  }
  static final class Names extends LocaleNameProvider {
    public Locale[] getAvailableLocales() { return new Locale[]{Locale.ENGLISH}; }
    public String getDisplayLanguage(String s, Locale l) { return s; }
    public String getDisplayCountry(String s, Locale l) { return s; }
    public String getDisplayVariant(String s, Locale l) { return s; }
  }
  static final class DelayedItem implements Delayed {
    public long getDelay(TimeUnit unit) { return -1; }
    public int compareTo(Delayed value) { return this == value ? 0 : 1; }
  }
  static class Trap {
    public String toString() { throw new AssertionError(); }
    public int hashCode() { throw new AssertionError(); }
  }
  interface Operation { void run() throws Exception; }
  static String failure(Operation task) {
    try { task.run(); return "accepted"; }
    catch (Exception e) { return e.getClass().getSimpleName(); }
  }

  public static void main(String... args) throws Exception {
    var obj = new Trap();
    String expected = obj.getClass().getName() + "@" + Integer.toHexString(System.identityHashCode(obj));
    var cause = new IOException("cause");
    var missing = new NoSuchElementException("data", cause);
    System.out.println("identity=" + Objects.toIdentityString(obj).equals(expected) + "/"
        + failure(() -> Objects.toIdentityString(null)) + "/" + (missing.getCause() == cause) + "/"
        + missing.getMessage() + "/" + new NoSuchElementException(cause).getMessage());

    HashMap<String, Integer> map = HashMap.newHashMap(6);
    WeakHashMap<String, Integer> weak = WeakHashMap.newWeakHashMap(0);
    HashSet<String> set = HashSet.newHashSet(3);
    map.put("a", 1); map.put("b", 2); weak.putAll(map); set.addAll(weak.keySet());
    System.out.println("capacity=" + set.size() + "/" + weak.equals(map) + "/"
        + failure(() -> HashMap.newHashMap(-1)) + "/" + failure(() -> HashSet.newHashSet(-2))
        + "/" + failure(() -> WeakHashMap.newWeakHashMap(-3)));
    var linked = new LinkedList<>(List.of(0,1,2,3,4,5,6,7,8));
    var array = new ArrayList<>(linked);
    RandomGenerator r = new SplittableRandom(145L);
    Collections.shuffle(linked, r);
    Collections.shuffle(array, r);
    System.out.println("shuffle=" + linked + "/" + array + "/" + r.nextInt());

    var ints = new IntSummaryStatistics(4,-9,17,14);
    ints.accept(20);
    var longs = new LongSummaryStatistics(3,Long.MIN_VALUE,Long.MAX_VALUE,-1);
    longs.combine(new LongSummaryStatistics(1,-5,-5,-5));
    var doubles = new DoubleSummaryStatistics(2,-1.5,2.5,1.0);
    doubles.accept(3.5);
    System.out.println("summary=" + ints.getMin() + "/" + ints.getMax() + "/" + ints.getSum() + "/"
        + longs.getCount() + "/" + longs.getSum() + "/" + Double.doubleToLongBits(doubles.getAverage())
        + "/" + new IntSummaryStatistics(0,1,-1,3).getMin());
    System.out.println("summary-invalid=" + failure(() -> new LongSummaryStatistics(-1,1,2,3)) + "/"
        + failure(() -> new IntSummaryStatistics(2,3,1,5)) + "/"
        + failure(() -> new DoubleSummaryStatistics(1,Double.NaN,1,2)) + "/"
        + Double.isNaN(new DoubleSummaryStatistics(1,Double.NaN,Double.NaN,Double.NaN).getSum()));

    var properties = new Properties(12);
    properties.setProperty("key", "東京 & café");
    var out = new ByteArrayOutputStream();
    properties.storeToXML(out, "notes", StandardCharsets.UTF_8);
    var copy = new Properties();
    copy.loadFromXML(new ByteArrayInputStream(out.toByteArray()));
    System.out.println("properties=" + properties.equals(copy) + "/" + failure(() -> new Properties(-1)));
    String name = Labels.class.getName();
    Module module = UtilBasics.class.getModule();
    System.out.println("bundles=" + ResourceBundle.getBundle(name, Locale.FRANCE, module).getString("language")
        + "/" + ResourceBundle.getBundle(name, module).containsKey("language")
        + "/" + failure(() -> ResourceBundle.getBundle(name, String.class.getModule()))
        + "/" + failure(() -> ResourceBundle.getBundle(name, (Module) null)));
    var names = new Names();
    System.out.println("locale=" + Currency.getInstance("ALL").getNumericCodeAsString() + "/"
        + Currency.getInstance("USD").getNumericCodeAsString() + "/"
        + names.getDisplayUnicodeExtensionKey("nu", Locale.FRENCH) + "/"
        + names.getDisplayUnicodeExtensionType("latn", "nu", Locale.ENGLISH) + "/"
        + failure(() -> names.getDisplayUnicodeExtensionKey(null, Locale.ENGLISH)));

    var lock = new StampedLock();
    long optimistic = lock.tryOptimisticRead();
    long read = lock.readLock(); lock.unlockRead(read);
    long write = lock.writeLock(); lock.unlockWrite(write);
    int modes = 0;
    for (long stamp : new long[]{0, optimistic, read, write, 127, 128, 129, -1L, Long.MIN_VALUE}) {
      modes = modes * 17 + (StampedLock.isLockStamp(stamp) ? 1 : 0)
          + (StampedLock.isReadLockStamp(stamp) ? 2 : 0)
          + (StampedLock.isWriteLockStamp(stamp) ? 4 : 0)
          + (StampedLock.isOptimisticReadStamp(stamp) ? 8 : 0);
    }
    LockSupport.setCurrentBlocker(obj);
    boolean blocked = LockSupport.getBlocker(Thread.currentThread()) == obj;
    LockSupport.setCurrentBlocker(null);
    System.out.println("locks=" + modes + "/" + blocked + "/" + (LockSupport.getBlocker(Thread.currentThread()) == null)
        + "/" + AbstractQueuedLongSynchronizer.class.getConstructor().getParameterCount());

    var q = new DelayQueue<DelayedItem>();
    var delayed = new DelayedItem();
    q.add(delayed);
    var keys = ConcurrentHashMap.<Integer>newKeySet();
    keys.addAll(List.of(7,8,9));
    System.out.println("queue=" + (q.remove() == delayed) + "/" + failure(q::remove) + "/"
        + keys.removeAll(List.of(7,9)) + "/" + keys.contains(8));
  }
}
