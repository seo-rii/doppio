package java.util;

import java.util.regex.MatchResult;
import java.util.regex.Pattern;

/** Per-scanner state shared by lazy spliterators, initialized on first use. */
final class DoppioScanPosition {
  private static final Pattern STEP = Pattern.compile("(?s).");
  int version;
  private boolean finding;
  private boolean stepping;
  private MatchResult result;

  static DoppioScanPosition get(DoppioScanPosition current) {
    return current == null ? new DoppioScanPosition() : current;
  }

  static void change(DoppioScanPosition current) {
    // findAll traverses the matcher directly on the JDK. Its use of the
    // retained horizon search here must not count as a public scanner call.
    if (current != null && !current.finding) current.version++;
  }

  static void locale(DoppioScanPosition current, Locale before, Locale after) {
    if (current != null && !Objects.equals(before, after)) change(current);
  }

  static void radix(DoppioScanPosition current, int before, int after) {
    if (before != after) change(current);
  }

  void check(int expected) {
    if (expected >= 0 && expected != version) throw new ConcurrentModificationException();
  }

  MatchResult find(Scanner scanner, Pattern pattern, boolean advance) {
    finding = true;
    try {
      if (advance) {
        stepping = true;
        if (scanner.findWithinHorizon(STEP, 0) == null) return null;
        stepping = false;
      }
      if (scanner.findWithinHorizon(pattern, 0) == null) return null;
      return result == null ? scanner.match() : result;
    } finally {
      finding = stepping = false;
      result = null;
    }
  }

  // A zero-width find advances by one UTF-16 code unit. Dot can consume
  // two units for a supplementary character, so correct the cursor here.
  static int end(DoppioScanPosition state, Scanner scanner, int position, String match) {
    if (state == null || !state.finding || match == null) return position;
    if (state.stepping) return position - match.length() + 1;
    state.result = scanner.match();
    return position;
  }

  static boolean valid(DoppioScanPosition state, boolean matched) {
    return matched && (state == null || !state.finding);
  }
}
