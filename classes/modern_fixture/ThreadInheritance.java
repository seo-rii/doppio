package classes.modern_test;

import java.time.Duration;

public final class ThreadInheritance {
  static void check(boolean ok) { if (!ok) throw new AssertionError(); }

  static final class Local extends InheritableThreadLocal<String> {
    int calls;
    boolean reject;
    boolean reenter;
    protected String childValue(String value) {
      calls++;
      check(get().equals(value));
      if (reject) throw new IllegalStateException("childValue");
      if (reenter) {
        reenter = false;
        new Thread(null,null,"nested",0,false);
        check(get().equals(value));
      }
      return value + "/copy";
    }
  }

  static final class Child extends Thread {
    Child(ThreadGroup group, Runnable task, boolean inherit) {
      super(group,task,"child",4096,inherit);
    }
    public void setContextClassLoader(ClassLoader loader) {
      throw new AssertionError("constructor called a subclass setter");
    }
  }

  static void inheritance() throws Exception {
    // Start the virtual scheduler before installing the callback being counted.
    Thread.startVirtualThread(() -> {}).join();
    Thread parent = Thread.currentThread();
    ClassLoader previous = parent.getContextClassLoader();
    ClassLoader custom = new ClassLoader(previous) {};
    Local local = new Local();
    String[] result = {"unstarted"};
    Runnable task = () -> result[0] = local.get();
    ThreadGroup group = new ThreadGroup("inheritance-test");
    group.setMaxPriority(3);
    try {
      parent.setContextClassLoader(custom);
      local.set("parent");
      local.reject = true;
      Thread child = new Child(group,task,false);
      check(local.calls == 0 && local.get().equals("parent"));
      check(child.getThreadGroup() == group && child.getPriority() == Math.min(3,parent.getPriority()));
      check(child.getName().equals("child") && child.isDaemon() == parent.isDaemon());
      check(child.getContextClassLoader() == ClassLoader.getSystemClassLoader());
      child.start();
      child.join();
      check(result[0] == null && local.get().equals("parent"));
      System.out.println("suppressed=no-callback,empty-child,system-loader,group-priority");

      for (boolean inherit : new boolean[]{false,true}) {
        try { new Thread(group,task,null,0,inherit); throw new AssertionError("null name accepted"); }
        catch (NullPointerException expected) {}
        check(local.calls == 0 && local.get().equals("parent"));
      }
      try { new Thread(null,task,"reject",0,true); throw new AssertionError("lost callback failure"); }
      catch (IllegalStateException expected) { check("childValue".equals(expected.getMessage())); }
      check(local.calls == 1 && local.get().equals("parent"));
      check(parent.getContextClassLoader() == custom);
      System.out.println("failure=invalid-name,callback-exception,parent-preserved");

      local.reject = false;
      local.reenter = true;
      Thread copy = new Thread(null,task,"snapshot",0,true);
      check(local.calls == 2 && !local.reenter && copy.getContextClassLoader() == custom);
      check(copy.getThreadGroup() == parent.getThreadGroup());
      local.set("later");
      copy.start();
      copy.join();
      check(result[0].equals("parent/copy") && local.get().equals("later") && local.calls == 2);
      System.out.println("inherited=snapshot,one-callback,nested-construction,parent-loader");

      Thread legacy = new Thread(null,task,"ordinary",0);
      check(local.calls == 3);
      legacy.start();
      legacy.join();
      check(result[0].equals("later/copy"));
      for (Thread.Builder builder : new Thread.Builder[]{Thread.ofPlatform(), Thread.ofVirtual()}) {
        result[0] = "unstarted";
        Thread isolated = builder.inheritInheritableThreadLocals(false).unstarted(task);
        check(isolated.getContextClassLoader() == ClassLoader.getSystemClassLoader());
        isolated.start();
        isolated.join();
        check(result[0] == null && local.calls == 3 && local.get().equals("later"));
      }
      System.out.println("existing=legacy-copy,platform-opt-out,virtual-opt-out");
    } finally {
      parent.setContextClassLoader(previous);
      local.remove();
    }
  }

  static void sleep() throws Exception {
    try { Thread.sleep((Duration)null); throw new AssertionError("null duration accepted"); }
    catch (NullPointerException expected) {}
    Thread.sleep(Duration.ofNanos(1));
    Thread.currentThread().interrupt();
    Thread.sleep(Duration.ofNanos(-1));
    check(Thread.currentThread().isInterrupted());
    for (Duration duration : new Duration[]{Duration.ZERO, Duration.ofMillis(5), Duration.ofSeconds(Long.MAX_VALUE)}) {
      Thread.currentThread().interrupt();
      try { Thread.sleep(duration); throw new AssertionError("lost interrupt"); }
      catch (InterruptedException expected) { check(!Thread.currentThread().isInterrupted()); }
    }
    System.out.println("sleep=null,negative,zero,fraction,interrupt,saturation");
  }

  public static void main(String[] args) throws Exception {
    inheritance();
    sleep();
  }
}
