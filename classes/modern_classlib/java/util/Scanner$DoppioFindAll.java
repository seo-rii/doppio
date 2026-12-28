package java.util;

import java.util.function.Consumer;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

final class Scanner$DoppioFindAll {
  private Scanner$DoppioFindAll() {}

  public static Stream<MatchResult> stream(Scanner scanner, String pattern) {
    return stream(scanner, Pattern.compile(pattern));
  }

  public static Stream<MatchResult> stream(Scanner scanner, Pattern pattern) {
    return stream(scanner, pattern, new DoppioScanPosition());
  }

  static Stream<MatchResult> stream(Scanner scanner, String pattern, DoppioScanPosition state) {
    return stream(scanner, Pattern.compile(pattern), state);
  }

  static Stream<MatchResult> stream(Scanner scanner, Pattern pattern, DoppioScanPosition state) {
    Objects.requireNonNull(pattern);
    Spliterator<MatchResult> matches = new Spliterators.AbstractSpliterator<MatchResult>(
        Long.MAX_VALUE, Spliterator.ORDERED | Spliterator.NONNULL) {
      private int expected = -1;
      private boolean advance;

      public boolean tryAdvance(Consumer<? super MatchResult> action) {
        state.check(expected);
        MatchResult match = state.find(scanner, pattern, advance);
        expected = state.version;
        if (match == null) return false;
        advance = match.start() == match.end();
        action.accept(match);
        state.check(expected);
        return true;
      }
    };
    return StreamSupport.stream(matches, false).onClose(scanner::close);
  }
}
