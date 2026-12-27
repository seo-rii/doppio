package sun.misc;

import java.lang.ref.PhantomReference;
import java.lang.ref.ReferenceQueue;
import java.nio.MappedByteBuffer;

/** Bridge the retained direct-buffer ABI to the guest cleaner daemon. */
public class Cleaner extends PhantomReference<Object> {
  private static final ReferenceQueue<Object> QUEUE = new ReferenceQueue<>();
  private static final java.lang.ref.Cleaner WORKER = java.lang.ref.Cleaner.create();
  private final java.lang.ref.Cleaner.Cleanable ticket;

  private Cleaner(Object owner, Runnable action) {
    super(owner, QUEUE);
    if (owner instanceof MappedByteBuffer) bindMapping(action);
    // Register the original action, never the Cleaner or a closure over the
    // buffer. Explicit and automatic cleanup share the same single claim.
    ticket = WORKER.register(owner, action);
  }

  private static native void bindMapping(Runnable action);

  public static Cleaner create(Object owner, Runnable action) {
    return action == null ? null : new Cleaner(owner, action);
  }

  public void clean() {
    ticket.clean();
    clear();
  }
}
