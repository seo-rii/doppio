package java.util.concurrent.locks;

/** Stamps use seven reader bits and one writer bit, with the remaining bits holding the version. */
final class DoppioStamps {
  private static final long READERS = 127L, WRITER = 128L;

  private DoppioStamps() {}

  static boolean isReadLockStamp(long stamp) { return (stamp & READERS) != 0; }
  static boolean isWriteLockStamp(long stamp) { return (stamp & (READERS | WRITER)) == WRITER; }
  static boolean isLockStamp(long stamp) { return (stamp & (READERS | WRITER)) != 0; }
  static boolean isOptimisticReadStamp(long stamp) { return stamp != 0 && !isLockStamp(stamp); }
}
