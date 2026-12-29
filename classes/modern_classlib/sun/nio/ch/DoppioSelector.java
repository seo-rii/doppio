package sun.nio.ch;

import java.io.IOException;
import java.nio.channels.*;
import java.nio.channels.spi.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** A selector for the VM's channels. An event generation bridges
 * the time between testing readiness in Java and entering the host wait. */
final class DoppioSelector extends AbstractSelector {
  private final Set<SelectionKey> registrations = ConcurrentHashMap.newKeySet();
  private final Set<SelectionKey> keys = Collections.unmodifiableSet(registrations);
  private final Set<SelectionKey> ready = new LinkedHashSet<>();
  private final Set<SelectionKey> selected = new AbstractSet<SelectionKey>() {
    public int size() { return ready.size(); }
    public Iterator<SelectionKey> iterator() { return ready.iterator(); }
    public void clear() { ready.clear(); }
    public boolean remove(Object key) { return ready.remove(key); }
  };
  private final AtomicBoolean signalled = new AtomicBoolean();

  DoppioSelector(SelectorProvider provider) { super(provider); }

  private static native int generation();
  private static native void awaitChange(int generation, int millis);
  static native void signal();

  private void ensureOpen() {
    if (!isOpen()) throw new ClosedSelectorException();
  }

  @Override public Set<SelectionKey> keys() {
    ensureOpen();
    return keys;
  }

  @Override public Set<SelectionKey> selectedKeys() {
    ensureOpen();
    return selected;
  }

  @Override protected SelectionKey register(AbstractSelectableChannel channel, int ops, Object attachment) {
    ensureOpen();
    if (!(channel instanceof DoppioReady)) throw new IllegalSelectorException();
    Key key = new Key(channel, ops, attachment);
    registrations.add(key);
    if (!isOpen()) {
      registrations.remove(key);
      key.cancel();
      throw new ClosedSelectorException();
    }
    return key;
  }

  private void purge() {
    Set<SelectionKey> cancelled = cancelledKeys();
    synchronized (cancelled) {
      for (SelectionKey key : cancelled) {
        registrations.remove(key);
        ready.remove(key);
        deregister((Key) key);
      }
      cancelled.clear();
    }
  }

  private int scan() throws IOException {
    synchronized (selected) {
      purge();
      int changes = 0;
      for (SelectionKey registration : registrations) {
        Key key = (Key) registration;
        if (!key.isValid()) continue;
        int interests = key.interests;
        int ops = ((DoppioReady) key.channel).readyOps(interests) & interests;
        if (ops == 0) continue;
        if (ready.add(key)) {
          key.operations = ops;
          changes++;
        } else if ((ops & ~key.operations) != 0) {
          key.operations |= ops;
          changes++;
        }
      }
      purge();
      return changes;
    }
  }

  @Override public int selectNow() throws IOException { return selectUntil(-1); }
  @Override public int select() throws IOException { return selectUntil(0); }
  @Override public int select(long timeout) throws IOException {
    if (timeout < 0) throw new IllegalArgumentException("Negative timeout");
    return selectUntil(timeout);
  }

  private synchronized int selectUntil(long timeout) throws IOException {
    ensureOpen();
    long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeout);
    if (timeout >= 0) begin();
    try {
      for (;;) {
        int before = generation();
        int changes = scan();
        boolean notified = signalled.getAndSet(false);
        if (changes != 0 || notified || timeout < 0 || !isOpen() || Thread.currentThread().isInterrupted()) return changes;
        int delay = 0;
        if (timeout > 0) {
          long remaining = deadline - System.nanoTime();
          if (remaining <= 0) return 0;
          delay = (int) Math.min(Integer.MAX_VALUE, 1 + (remaining - 1) / 1000000);
        }
        awaitChange(before, delay);
      }
    } finally {
      if (timeout >= 0) end();
    }
  }

  @Override public Selector wakeup() {
    if (isOpen()) {
      signalled.set(true);
      signal();
    }
    return this;
  }

  @Override protected void implCloseSelector() {
    signalled.set(true);
    signal();
    synchronized (this) {
      synchronized (selected) {
        for (SelectionKey key : registrations) {
          key.cancel();
          deregister((Key) key);
        }
        registrations.clear();
        ready.clear();
        Set<SelectionKey> cancelled = cancelledKeys();
        synchronized (cancelled) { cancelled.clear(); }
      }
    }
  }

  private final class Key extends AbstractSelectionKey {
    private final AbstractSelectableChannel channel;
    private volatile int interests;
    private volatile int operations;

    Key(AbstractSelectableChannel channel, int mask, Object attachment) {
      this.channel = channel;
      interestOps(mask);
      attach(attachment);
    }

    private void validate() {
      if (!isValid()) throw new CancelledKeyException();
    }

    @Override public SelectableChannel channel() { return channel; }
    @Override public Selector selector() { return DoppioSelector.this; }

    @Override public int interestOps() {
      validate();
      return interests;
    }

    @Override public SelectionKey interestOps(int mask) {
      validate();
      if ((mask & ~channel.validOps()) != 0) throw new IllegalArgumentException("Invalid channel interests");
      interests = mask;
      return this;
    }

    @Override public int readyOps() {
      validate();
      return operations;
    }
  }
}
