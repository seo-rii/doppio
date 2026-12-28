package java.lang.foreign;

import java.lang.ref.Cleaner;
import java.util.ArrayList;

public interface Arena extends SegmentAllocator, AutoCloseable {
  static Arena global() { return DoppioArena.GLOBAL; }
  static Arena ofAuto() { return new DoppioArena(null, false, true); }
  static Arena ofShared() { return new DoppioArena(null, true, false); }
  static Arena ofConfined() { return new DoppioArena(Thread.currentThread(), true, false); }
  MemorySegment allocate(long bytes, long alignment);
  MemorySegment.Scope scope();
  void close();
}

final class DoppioArena implements Arena, MemorySegment.Scope {
  static final DoppioArena GLOBAL = new DoppioArena(null, false, false);
  private static final class Auto { static final Cleaner CLEANER = Cleaner.create(); }
  private static final class Allocations implements Runnable {
    final ArrayList<DoppioRegion> regions = new ArrayList<>();
    final ArrayList<Runnable> cleanup = new ArrayList<>();
    public void run() {
      for (int i = cleanup.size()-1; i >= 0; i--) {
        try { cleanup.get(i).run(); } catch (Throwable ignored) { /* continue releasing allocations */ }
      }
      cleanup.clear();
      for (DoppioRegion region : regions) region.release();
      regions.clear();
    }
  }
  final Thread owner;
  private final boolean closeable;
  private final Allocations allocations = new Allocations();
  private volatile boolean alive = true;
  DoppioArena(Thread owner, boolean closeable, boolean auto) {
    this.owner = owner;
    this.closeable = closeable;
    if (auto) Auto.CLEANER.register(this, allocations);
  }
  public boolean isAlive() { return alive; }
  public MemorySegment.Scope scope() { return this; }
  void check() {
    if (owner != null && owner != Thread.currentThread()) throw new WrongThreadException();
    if (!alive) throw new IllegalStateException("Arena is closed");
  }
  public synchronized MemorySegment allocate(long bytes, long alignment) {
    check();
    if (bytes < 0 || alignment <= 0 || (alignment & (alignment - 1)) != 0) throw new IllegalArgumentException();
    if (bytes > Integer.MAX_VALUE || alignment > Integer.MAX_VALUE - Math.max(1, bytes)) throw new OutOfMemoryError();
    DoppioRegion region = new DoppioRegion((int)bytes, (int)alignment);
    allocations.regions.add(region);
    return new DoppioSegment(this, region, 0, (int)bytes, false);
  }
  synchronized void onClose(Runnable action) {
    check();
    if (this != GLOBAL) allocations.cleanup.add(action);
  }
  synchronized void register(DoppioRegion mapped) {
    check();
    allocations.regions.add(mapped);
  }
  private int activeCalls;
  synchronized void acquire() {
    check();
    activeCalls++;
  }
  synchronized void release() { activeCalls--; }

  public synchronized void close() {
    if (!closeable) throw new UnsupportedOperationException();
    check();
    if (activeCalls != 0) throw new IllegalStateException("Arena is in use");
    alive = false;
    allocations.run();
  }
}
