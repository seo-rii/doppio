package java.util;

import java.util.function.Consumer;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

final class Scanner$DoppioTokens {
  private Scanner$DoppioTokens() {}

  public static Stream<String> stream(Scanner scanner) {
    return stream(scanner, new DoppioScanPosition());
  }

  static Stream<String> stream(Scanner scanner, DoppioScanPosition state) {
    Spliterator<String> tokens = new Spliterators.AbstractSpliterator<String>(
        Long.MAX_VALUE, Spliterator.ORDERED | Spliterator.NONNULL) {
      private int expected = -1;

      public boolean tryAdvance(Consumer<? super String> action) {
        state.check(expected);
        if (!scanner.hasNext()) return false;
        String token = scanner.next();
        expected = state.version;
        action.accept(token);
        state.check(expected);
        return true;
      }
    };
    return StreamSupport.stream(tokens, false).onClose(scanner::close);
  }
}
