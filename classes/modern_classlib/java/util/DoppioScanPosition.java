package java.util;

import java.util.regex.MatchResult;

/** Detect a competing scan between stream elements without retaining the input. */
final class DoppioScanPosition {
  private boolean recorded;
  private int start, end;

  void remember(Scanner scanner) {
    MatchResult result = scanner.match();
    start = result.start();
    end = result.end();
    recorded = true;
  }

  void verify(Scanner scanner) {
    if (!recorded) return;
    recorded = false;
    try {
      MatchResult result = scanner.match();
      if (result.start() != start || result.end() != end) throw new ConcurrentModificationException();
    } catch (IllegalStateException lost) {
      throw new ConcurrentModificationException(lost);
    }
  }
}
