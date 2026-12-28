package javax.security.auth;

import java.util.Objects;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletionException;

final class DoppioSubject {
  private static final ScopedValue<Subject> ACTIVE = ScopedValue.newInstance();
  static Subject current() { return ACTIVE.isBound() ? ACTIVE.get() : null; }
  static <T> T callAs(Subject subject, Callable<T> task) {
    Objects.requireNonNull(task);
    try {
      return ScopedValue.where(ACTIVE,subject).call(task::call);
    } catch (Exception cause) {
      throw new CompletionException(cause);
    }
  }
}
