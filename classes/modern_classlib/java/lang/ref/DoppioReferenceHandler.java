package java.lang.ref;

/** Started lazily on the first queued weak or phantom registration. */
final class DoppioReferenceHandler implements Runnable {
  static {
    // The first application registering a reference must not leak its
    // inheritable thread locals into the VM-wide handler.
    Thread thread = Thread$DoppioBuilders.ofPlatform().name("Reference Handler")
        .inheritInheritableThreadLocals(false).daemon(true).unstarted(new DoppioReferenceHandler());
    thread.setContextClassLoader(null);
    bind(thread);
    thread.start();
  }

  private static native void bind(Thread thread);
  private static native void processNext();

  public void run() {
    for (;;) processNext();
  }
}
