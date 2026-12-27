package java.lang;

import java.util.Objects;
import java.util.Spliterator;
import java.util.Spliterators;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

/** Modern operations over the retained UTF-16 String representation. */
final class DoppioString {
  private DoppioString() {
  }

  private static void checkRange(int begin, int end, int length) {
    if (begin < 0 || begin > end || end > length) {
      throw new StringIndexOutOfBoundsException(
          "Range [" + begin + ", " + end + ") out of bounds for length " + length);
    }
  }

  static int indexOf(String input, int codePoint, int begin, int end) {
    checkRange(begin, end, input.length());
    if (!Character.isValidCodePoint(codePoint)) {
      return -1;
    }
    if (codePoint <= Character.MAX_VALUE) {
      for (int i = begin; i < end; i++) {
        if (input.charAt(i) == codePoint) {
          return i;
        }
      }
    } else {
      char high = Character.highSurrogate(codePoint);
      char low = Character.lowSurrogate(codePoint);
      // Both UTF-16 code units must lie inside the requested range.
      for (int i = begin; i < end - 1; i++) {
        if (input.charAt(i) == high && input.charAt(i + 1) == low) {
          return i;
        }
      }
    }
    return -1;
  }

  static int indexOf(String input, String needle, int begin, int end) {
    // Like the JDK, reject a null needle before validating the range.
    int length = needle.length();
    checkRange(begin, end, input.length());
    if (length == 0) {
      return begin;
    }
    int lastStart = end - length;
    char first = needle.charAt(0);
    for (int i = begin; i <= lastStart; i++) {
      if (input.charAt(i) == first && input.regionMatches(i, needle, 0, length)) {
        return i;
      }
    }
    return -1;
  }

  static String repeat(String value, int count) {
    if (count < 0) throw new IllegalArgumentException("count is negative: " + count);
    if (count == 1) return value;
    if (count == 0 || value.isEmpty()) return "";
    int n = value.length();
    if (count > (Integer.MAX_VALUE - 8) / n) throw new OutOfMemoryError("Required length exceeds implementation limit");
    char[] result = new char[count * n];
    value.getChars(0, n, result, 0);
    while (n < result.length) {
      int more = Math.min(n, result.length - n);
      System.arraycopy(result, 0, result, n, more);
      n += more;
    }
    return new String(result);
  }

  private static int leading(String value, int limit) {
    int offset = 0;
    while (offset < limit) {
      int cp = value.codePointAt(offset);
      if (!Character.isWhitespace(cp)) break;
      offset += Character.charCount(cp);
    }
    return offset;
  }

  private static int trailing(String value) {
    int offset = value.length();
    while (offset > 0) {
      int cp = value.codePointBefore(offset);
      if (!Character.isWhitespace(cp)) break;
      offset -= Character.charCount(cp);
    }
    return offset;
  }

  static boolean isBlank(String value) { return leading(value, value.length()) == value.length(); }
  static String stripLeading(String value) { return value.substring(leading(value, value.length())); }
  static String stripTrailing(String value) { return value.substring(0, trailing(value)); }
  static String strip(String value) {
    int begin = leading(value, value.length());
    return begin == value.length() ? "" : value.substring(begin, trailing(value));
  }

  static <R> R transform(String value, Function<? super String, ? extends R> action) {
    return action.apply(value);
  }

  static String formatted(String value, Object[] arguments) { return String.format(value, arguments); }

  private static final class Lines extends Spliterators.AbstractSpliterator<String> {
    private final String source;
    private int cursor;

    Lines(String source) {
      super((long) source.length() + 1, Spliterator.ORDERED | Spliterator.IMMUTABLE | Spliterator.NONNULL);
      this.source = source;
    }

    String nextLine() {
      int start = cursor, end = source.length();
      if (start == end) return null;
      while (cursor < end) {
        char c = source.charAt(cursor++);
        if (c == '\r' || c == '\n') {
          int stop = cursor - 1;
          if (c == '\r' && cursor < end && source.charAt(cursor) == '\n') cursor++;
          return source.substring(start, stop);
        }
      }
      return source.substring(start);
    }

    public boolean tryAdvance(Consumer<? super String> action) {
      Objects.requireNonNull(action);
      String line = nextLine();
      if (line == null) return false;
      action.accept(line);
      return true;
    }
  }

  static Stream<String> lines(String value) { return StreamSupport.stream(new Lines(value), false); }

  static String indent(String value, int amount) {
    if (value.isEmpty()) return "";
    String prefix = amount > 0 ? repeat(" ", amount) : "";
    int limit = amount == Integer.MIN_VALUE ? Integer.MAX_VALUE : -amount;
    Lines cursor = new Lines(value);
    StringBuilder out = new StringBuilder();
    for (String line; (line = cursor.nextLine()) != null;) {
      int start = amount < 0 ? leading(line, Math.min(limit, line.length())) : 0;
      out.append(prefix).append(line, start, line.length()).append('\n');
    }
    return out.toString();
  }

  static String stripIndent(String value) {
    if (value.isEmpty()) return "";
    char last = value.charAt(value.length() - 1);
    boolean terminated = last == '\n' || last == '\r';
    int margin = 0;
    if (!terminated) {
      margin = Integer.MAX_VALUE;
      Lines cursor = new Lines(value);
      for (String line; (line = cursor.nextLine()) != null;) {
        int indent = leading(line, line.length());
        // Include the last, unterminated line even if it contains only whitespace.
        if (indent < line.length() || cursor.cursor == value.length()) margin = Math.min(margin, indent);
      }
    }
    StringBuilder out = new StringBuilder();
    Lines cursor = new Lines(value);
    for (String line; (line = cursor.nextLine()) != null;) {
      int end = trailing(line);
      if (end != 0) out.append(line, margin, end);
      if (terminated || cursor.cursor < value.length()) out.append('\n');
    }
    return out.toString();
  }

  static String translateEscapes(String value) {
    int length = value.length();
    StringBuilder result = new StringBuilder(length);
    for (int i = 0; i < length; i++) {
      char c = value.charAt(i);
      if (c != '\\') {
        result.append(c);
        continue;
      }
      if (++i == length) throw new IllegalArgumentException("Unfinished escape sequence");
      c = value.charAt(i);
      switch (c) {
        case 'b': result.append('\b'); break;
        case 't': result.append('\t'); break;
        case 'n': result.append('\n'); break;
        case 'f': result.append('\f'); break;
        case 'r': result.append('\r'); break;
        case 's': result.append(' '); break;
        case '\\': case '\'': case '"': result.append(c); break;
        case '\r': if (i + 1 < length && value.charAt(i + 1) == '\n') i++; break;
        case '\n': break;
        default:
          if (c < '0' || c > '7') throw new IllegalArgumentException("Invalid escape sequence: \\" + c);
          int octal = c - '0';
          for (int remaining = c <= '3' ? 2 : 1; remaining > 0 && i + 1 < length; remaining--) {
            char digit = value.charAt(i + 1);
            if (digit < '0' || digit > '7') break;
            octal = 8 * octal + (digit - '0');
            i++;
          }
          result.append((char) octal);
      }
    }
    return result.toString();
  }
}
