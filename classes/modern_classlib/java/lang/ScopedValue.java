package java.lang;

import java.util.NoSuchElementException;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * Bindings for one dynamic extent on a guest thread. Ordinary threads start
 * without bindings. Structured task scopes would require their own explicit
 * propagation and lifetime checks.
 */
public final class ScopedValue<T> {
  private static final ThreadLocal<Scope> CURRENT = new ThreadLocal<>();

  private static final class Scope {
    final Carrier bindings;
    final Scope parent;

    Scope(Carrier bindings, Scope parent) {
      this.bindings = bindings;
      this.parent = parent;
    }
  }

  private ScopedValue() {}

  public static <T> ScopedValue<T> newInstance() { return new ScopedValue<>(); }

  @Override public int hashCode() { return System.identityHashCode(this); }

  public static <T> Carrier where(ScopedValue<T> key, T value) {
    return new Carrier(key, value, null);
  }

  @FunctionalInterface
  public interface CallableOp<T, X extends Throwable> {
    T call() throws X;
  }

  /** Persistent bindings, newest first. A carrier can be reused on other threads. */
  public static final class Carrier {
    private final ScopedValue<?> key;
    private final Object value;
    private final Carrier next;

    private Carrier(ScopedValue<?> key, Object value, Carrier next) {
      this.key = Objects.requireNonNull(key);
      this.value = value;
      this.next = next;
    }

    public <T> Carrier where(ScopedValue<T> key, T value) {
      return new Carrier(key, value, this);
    }

    private Carrier find(ScopedValue<?> key) {
      for (Carrier entry = this; entry != null; entry = entry.next)
        if (entry.key == key) return entry;
      return null;
    }

    @SuppressWarnings("unchecked")
    public <T> T get(ScopedValue<T> key) {
      Carrier entry = find(Objects.requireNonNull(key));
      if (entry == null) throw new NoSuchElementException("No mapping present");
      return (T) entry.value;
    }

    private Scope enter() {
      Scope previous = CURRENT.get();
      CURRENT.set(new Scope(this, previous));
      return previous;
    }

    private static void restore(Scope previous) {
      if (previous == null) CURRENT.remove();
      else CURRENT.set(previous);
    }

    public <R, X extends Throwable> R call(CallableOp<? extends R, X> op) throws X {
      Objects.requireNonNull(op);
      Scope previous = enter();
      try { return op.call(); }
      finally { restore(previous); }
    }

    public void run(Runnable op) {
      Objects.requireNonNull(op);
      Scope previous = enter();
      try { op.run(); }
      finally { restore(previous); }
    }
  }

  // A binding can hold null. The entry itself distinguishes presence from absence.
  private Carrier lookup() {
    for (Scope scope = CURRENT.get(); scope != null; scope = scope.parent) {
      Carrier entry = scope.bindings.find(this);
      if (entry != null) return entry;
    }
    return null;
  }

  @SuppressWarnings("unchecked")
  public T get() {
    Carrier entry = lookup();
    if (entry == null) throw new NoSuchElementException("ScopedValue not bound");
    return (T) entry.value;
  }

  public boolean isBound() { return lookup() != null; }

  @SuppressWarnings("unchecked")
  public T orElse(T other) {
    Objects.requireNonNull(other);
    Carrier entry = lookup();
    return entry == null ? other : (T) entry.value;
  }

  @SuppressWarnings("unchecked")
  public <X extends Throwable> T orElseThrow(Supplier<? extends X> exceptionSupplier) throws X {
    Objects.requireNonNull(exceptionSupplier);
    Carrier entry = lookup();
    if (entry == null) throw Objects.requireNonNull(exceptionSupplier.get());
    return (T) entry.value;
  }
}
