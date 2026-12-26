package classes.modern_test;

import java.io.IOException;
import java.util.NoSuchElementException;

/** Compile once with stock javac --release 25 and run the same bytes on all three hosts. */
public final class ScopedValueRegression {
  private static final ScopedValue<Object> A = ScopedValue.newInstance();
  private static final ScopedValue<String> B = ScopedValue.newInstance();
  private static final Object OUTER = new Object();
  private static final Object INNER = new Object();

  private static void require(boolean condition, String detail) {
    if (!condition) throw new AssertionError(detail);
  }

  private static void expect(Class<? extends Throwable> kind, Runnable action) {
    try { action.run(); }
    catch (Throwable thrown) {
      if (thrown.getClass() != kind) throw new AssertionError(thrown);
      return;
    }
    throw new AssertionError("Expected " + kind.getName());
  }

  private static void unbound() throws IOException {
    require(!A.isBound() && !B.isBound() && A.orElse(OUTER) == OUTER, "empty context");
    expect(NoSuchElementException.class, () -> A.get());
    IOException reason = new IOException("unbound");
    try {
      A.orElseThrow(() -> reason);
      throw new AssertionError("missing fallback");
    } catch (IOException thrown) {
      require(thrown == reason, "fallback identity");
    }
    expect(NullPointerException.class, () -> A.orElse(null));
    expect(NullPointerException.class, () -> A.orElseThrow(null));
    expect(NullPointerException.class, () -> A.orElseThrow(() -> null));
    System.out.println("SCOPED|unbound|fallback=identity|missing=NoSuchElementException");
  }

  private static void nulls() {
    ScopedValue.Carrier nullable = ScopedValue.where(A, null);
    require(nullable.get(A) == null, "present null");
    expect(NullPointerException.class, () -> ScopedValue.where(null, OUTER));
    expect(NullPointerException.class, () -> nullable.where(null, OUTER));
    expect(NullPointerException.class, () -> nullable.get(null));
    expect(NullPointerException.class, () -> nullable.run(null));
    expect(NullPointerException.class, () -> nullable.call(null));
    nullable.run(() -> {
      require(A.isBound() && A.get() == null && A.orElse(INNER) == null, "bound null");
      require(A.orElseThrow(() -> { throw new AssertionError("eager fallback"); }) == null,
          "lazy fallback");
      expect(NullPointerException.class, () -> A.orElse(null));
      expect(NullPointerException.class, () -> A.orElseThrow(null));
    });
    require(!A.isBound(), "restore after null");
    System.out.println("SCOPED|null|bound=true|fallbackCalls=0|nullArguments=rejected");
  }

  private static void composition() {
    ScopedValue.Carrier single = ScopedValue.where(A, OUTER);
    ScopedValue.Carrier pair = single.where(B, "retained");
    ScopedValue.Carrier newer = pair.where(A, INNER);
    require(single.get(A) == OUTER && pair.get(A) == OUTER && newer.get(A) == INNER,
        "persistent key rebinding");
    require("retained".equals(newer.get(B)), "second binding lost");
    expect(NoSuchElementException.class, () -> single.get(B));
    pair.run(() -> {
      expect(NoSuchElementException.class, () -> single.get(B));
      require(A.get() == OUTER && B.get().equals("retained"), "outer context");
      Object returned = ScopedValue.where(A, INNER).call(() -> {
        require(A.get() == INNER && B.get().equals("retained"), "inner context");
        return A.get();
      });
      require(returned == INNER && A.get() == OUTER, "call restore");
      newer.run(() -> require(A.get() == INNER, "latest binding"));
      require(A.get() == OUTER && B.isBound(), "run restore");
    });
    require(single.call(() -> null) == null && !A.isBound() && !B.isBound(), "outer restore");
    System.out.println("SCOPED|composition|keys=2|latest=inner|result=identity|restored=true");
  }

  private static void failures() {
    IOException checked = new IOException("checked");
    Error abrupt = new Error("abrupt");
    ScopedValue.Carrier inner = ScopedValue.where(A, INNER).where(B, "inner");
    ScopedValue.where(A, OUTER).run(() -> {
      try {
        inner.call(() -> { throw checked; });
        throw new AssertionError("missing checked exception");
      } catch (IOException e) {
        require(e == checked && A.get() == OUTER && !B.isBound(), "checked restore");
      }
      try {
        inner.run(() -> { throw abrupt; });
        throw new AssertionError("missing abrupt exit");
      } catch (Error e) {
        require(e == abrupt && A.get() == OUTER && !B.isBound(), "abrupt restore");
      }
    });
    expect(IllegalStateException.class, () -> inner.run(() -> { throw new IllegalStateException(); }));
    require(!A.isBound() && !B.isBound(), "leaked after failure");
    System.out.println("SCOPED|failure|checked=identical|error=identical|restored=true");
  }

  private static void isolation() throws InterruptedException {
    ScopedValue.Carrier common = ScopedValue.where(A, OUTER);
    Throwable[] failure = new Throwable[1];
    Object[] observed = new Object[1];
    common.call(() -> {
      Thread child = new Thread(() -> {
        try {
          require(!A.isBound() && !B.isBound(), "ordinary thread inherited bindings");
          common.run(() -> {
            require(A.get() == OUTER, "carrier reuse");
            ScopedValue.where(A, INNER).run(() -> observed[0] = A.get());
            require(A.get() == OUTER, "child restore");
          });
          require(!A.isBound(), "child leak");
        } catch (Throwable t) { failure[0] = t; }
      });
      child.start();
      child.join();
      if (failure[0] != null) throw new AssertionError(failure[0]);
      require(observed[0] == INNER && A.get() == OUTER, "child or parent context");
      return null;
    });
    require(!A.isBound() && !B.isBound(), "parent leak");
    System.out.println("SCOPED|isolation|inherited=false|carrier=reused|parent=restored");
  }

  public static void main(String[] args) throws Exception {
    unbound();
    nulls();
    composition();
    failures();
    isolation();
    System.out.println("SCOPED_VALUE_OK|5");
  }
}
