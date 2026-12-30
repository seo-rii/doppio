package probes;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicInteger;

public final class NativeSharing {
  private static native ByteBuffer memory();
  private static native int getByte(int offset);
  private static native void setByte(int offset, int value);
  static native void inspect(ByteBuffer part, Object words, ByteBuffer heap);
  private static native int runWorkers(ThreadGroup group);
  private static native int nested(int n);
  private static final AtomicInteger count = new AtomicInteger();
  private static final Thread[] workers = new Thread[4];

  private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
  private static void edit(ByteBuffer part) {
    check(part.get(1) == 59);
    part.put(3, (byte)76);
  }
  private static final AtomicInteger handled = new AtomicInteger();
  private static Thread replacement;
  private static void failOnDetach() {
    Thread.currentThread().setUncaughtExceptionHandler((thread, error) -> {
      if (thread==workers[2] && Thread.currentThread()==thread &&
          error instanceof IllegalStateException && "at detach".equals(error.getMessage()) &&
          nested(2)==122) handled.incrementAndGet();
    });
    throw new IllegalStateException("at detach");
  }
  private static boolean reattached() {
    replacement=Thread.currentThread();
    return replacement!=workers[2] && replacement.isDaemon() && replacement.getName().equals("reattached")
        && replacement.getThreadGroup().getName().equals("attached")
        && !workers[2].isAlive() && handled.get()==1;
  }
  private static int report(int id) {
    Thread current = Thread.currentThread();
    check(current.isAlive() && !current.isVirtual());
    check(current.getName().equals("native-" + id));
    check(current.isDaemon() == (id%2 != 0));
    check(current.getThreadGroup().getName().equals("attached"));
    check(current.getContextClassLoader() == null);
    check(workers[id] == null);
    workers[id] = current;
    count.incrementAndGet();
    return nested(id);
  }
  public static void main(String[] args) throws Exception {
    System.loadLibrary("shared");
    if (args.length>0 && args[0].equals("helper")) {
      check(memory()==null && runWorkers(new ThreadGroup("attached"))==0 && count.get()==0);
      System.out.println("isolated|no-address|no-attach|alive");
      return;
    }
    ByteBuffer storage = memory();
    check(storage.isDirect() && storage.capacity()==64 && storage.order()==ByteOrder.BIG_ENDIAN);
    storage.put(7,(byte)91);
    check(getByte(7)==91);
    setByte(9,133);
    check((storage.get(9)&255)==133);
    ByteBuffer other = memory();
    other.putInt(16,0x01020304);
    check(storage.getInt(16)==0x01020304 && getByte(18)==3);
    byte[] block=new byte[]{9,7,5,3};
    storage.position(32).put(block);
    check(getByte(32)==9 && getByte(35)==3);
    System.out.println("native|direct|shared|alias|bulk");
    ByteBuffer input=ByteBuffer.allocateDirect(32);
    input.put(8,(byte)33);
    ByteBuffer part=input.slice(8,16);
    inspect(part,part.order(ByteOrder.nativeOrder()).asIntBuffer(),ByteBuffer.allocate(16));
    check(input.get(9)==59 && input.get(11)==76 && input.get(23)==-2);
    System.out.println("guest|slice|int-view|heap-denied|reentrant");
    check(runWorkers(new ThreadGroup("attached"))==4);
    for (Thread worker : workers) {
      worker.join(5000);
      check(!worker.isAlive());
    }
    replacement.join(5000);
    check(!replacement.isAlive() && handled.get()==1);
    System.out.println("detach|pending|uncaught-handler|nested|reattach");
    synchronized (NativeSharing.class) { check(count.get()==4); }
    System.out.println("pthread|4 callbacks|group|daemon|nested|detached|joined|unlocked");
  }
}
