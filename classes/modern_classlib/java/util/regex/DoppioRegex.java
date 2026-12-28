package java.util.regex;

import java.util.Collections;
import java.util.ConcurrentModificationException;
import java.util.Map;
import java.util.Objects;
import java.util.Spliterator;
import java.util.Spliterators;
import java.util.TreeMap;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

/** Public API adapters that share the retained Matcher's groups and append cursor. */
final class DoppioRegex {
  private DoppioRegex() {}

  static Map<String,Integer> namedGroups(Pattern pattern) {
    // A deserialized pattern compiles lazily on its first matcher.
    if (pattern.namedGroups == null) pattern.matcher("");
    Map<String,Integer> names = pattern.namedGroups;
    // A sorted copy rejects null keys, including when the map is empty.
    TreeMap<String,Integer> copy = new TreeMap<>();
    if (names != null) copy.putAll(names);
    return Collections.unmodifiableMap(copy);
  }

  static Predicate<String> asMatchPredicate(Pattern pattern) {
    return input -> pattern.matcher(input).matches();
  }

  static Map<String,Integer> namedGroups(Matcher matcher) { return namedGroups(matcher.pattern()); }
  static boolean hasMatch(Matcher matcher) { return matcher.first >= 0; }

  /** Hide the mutable Matcher used internally by the old toMatchResult body. */
  static MatchResult snapshot(MatchResult copy) {
    return new MatchResult() {
      public int start() { return copy.start(); }
      public int start(int group) { return copy.start(group); }
      public int end() { return copy.end(); }
      public int end(int group) { return copy.end(group); }
      public String group() { return copy.group(); }
      public String group(int group) { return copy.group(group); }
      public int groupCount() { return copy.groupCount(); }
      public boolean hasMatch() { return DoppioRegex.hasMatch((Matcher)copy); }
      public Map<String,Integer> namedGroups() { return DoppioRegex.namedGroups((Matcher)copy); }
    };
  }

  static Matcher appendReplacement(Matcher m, StringBuilder builder, String replacement) {
    int start = m.start();
    int initialLength = builder.length();
    builder.append(m.text, m.lastAppendPosition, start);
    try {
      expand(m, builder, replacement);
    } catch (IllegalArgumentException malformed) {
      builder.setLength(initialLength);
      throw malformed;
    }
    m.lastAppendPosition = m.end();
    return m;
  }

  private static void expand(Matcher m, StringBuilder builder, String replacement) {
    for (int pos = 0; pos < replacement.length();) {
      char c = replacement.charAt(pos++);
      if (c == '\\') {
        if (pos == replacement.length()) throw new IllegalArgumentException("Missing quoted character");
        builder.append(replacement.charAt(pos++));
      } else if (c != '$') {
        builder.append(c);
      } else {
        if (pos == replacement.length()) throw new IllegalArgumentException("Missing group reference");
        c = replacement.charAt(pos++);
        String group;
        if (c == '{') {
          int end = replacement.indexOf('}', pos);
          if (end < 0) throw new IllegalArgumentException("Missing closing brace for named group");
          group = m.group(replacement.substring(pos, end));
          pos = end + 1;
        } else {
          if (c < '0' || c > '9') throw new IllegalArgumentException("Illegal group reference");
          int index = c - '0';
          while (pos < replacement.length()) {
            char next = replacement.charAt(pos);
            if (next < '0' || next > '9') break;
            int candidate = 10 * index + (next - '0');
            if (candidate > m.groupCount()) break;
            index = candidate;
            pos++;
          }
          group = m.group(index);
        }
        if (group != null) builder.append(group);
      }
    }
  }

  static StringBuilder appendTail(Matcher m, StringBuilder builder) {
    return builder.append(m.text, m.lastAppendPosition, m.text.length());
  }

  static String replaceFirst(Matcher m, Function<MatchResult,String> replacer) {
    return replace(m, replacer, true);
  }

  static String replaceAll(Matcher m, Function<MatchResult,String> replacer) {
    return replace(m, replacer, false);
  }

  private static String replace(Matcher m, Function<MatchResult,String> replacer, boolean firstOnly) {
    Objects.requireNonNull(replacer);
    if (!m.reset().find()) return m.text.toString();
    StringBuilder builder = new StringBuilder();
    do {
      Cursor before = new Cursor(m);
      String text = replacer.apply(m);
      before.check(m);
      appendReplacement(m, builder, text);
    } while (!firstOnly && m.find());
    return appendTail(m, builder).toString();
  }

  // The retained matcher has no modification counter. Detect changes to its
  // cursor, selected pattern, input and region without retaining other matchers.
  private static final class Cursor {
    final Pattern pattern;
    final CharSequence text;
    final int first, last, from, to, append;
    final int[] groups;

    Cursor(Matcher m) {
      pattern = m.pattern();
      text = m.text;
      first = m.first;
      last = m.last;
      from = m.from;
      to = m.to;
      append = m.lastAppendPosition;
      groups = m.groups;
    }

    void check(Matcher m) {
      if (pattern != m.pattern() || text != m.text || groups != m.groups ||
          first != m.first || last != m.last || from != m.from || to != m.to ||
          append != m.lastAppendPosition) throw new ConcurrentModificationException();
    }
  }

  static Stream<MatchResult> results(Matcher matcher) {
    Spliterator<MatchResult> matches = new Spliterators.AbstractSpliterator<MatchResult>(
        Long.MAX_VALUE, Spliterator.ORDERED | Spliterator.NONNULL) {
      private Cursor cursor;
      private boolean done;

      public boolean tryAdvance(Consumer<? super MatchResult> action) {
        Objects.requireNonNull(action);
        if (done) return false;
        if (cursor != null) cursor.check(matcher);
        if (!matcher.find()) {
          done = true;
          return false;
        }
        cursor = new Cursor(matcher);
        action.accept(matcher.toMatchResult());
        return true;
      }
    };
    return StreamSupport.stream(matches, false);
  }
}
