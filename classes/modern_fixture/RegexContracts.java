package classes.modern_test;

import java.util.ConcurrentModificationException;
import java.util.List;
import java.util.Map;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

public final class RegexContracts {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  private static void expect(Class<? extends RuntimeException> type, Runnable action) {
    try {
      action.run();
      throw new AssertionError("Expected " + type.getName());
    } catch (RuntimeException e) {
      if (e.getClass() != type) throw e;
    }
  }

  static class Minimal implements MatchResult {
    public int start() { return start(0); }
    public int start(int n) { return n; }
    public int end() { return end(0); }
    public int end(int n) { return n + 2; }
    public String group() { return group(0); }
    public String group(int n) { return "index" + n; }
    public int groupCount() { return 2; }
  }

  public static void main(String[] args) {
    MatchResult minimal = new Minimal();
    expect(UnsupportedOperationException.class, () -> minimal.namedGroups());
    expect(UnsupportedOperationException.class, () -> minimal.hasMatch());
    MatchResult custom = new Minimal() {
      public Map<String,Integer> namedGroups() { return Map.of("id", 2); }
    };
    check(custom.start("id") == 2 && custom.end("id") == 4 && custom.group("id").equals("index2"));
    expect(IllegalArgumentException.class, () -> custom.start("missing"));
    System.out.println("defaults|group|start|end|unsupported");

    Pattern p = Pattern.compile("(?<name>[a-z]+)(?<id>\\d+)?");
    Matcher m = p.matcher("ab12 cd");
    check(p.namedGroups().equals(Map.of("name", 1, "id", 2)) && m.namedGroups().equals(p.namedGroups()));
    check(!m.hasMatch() && !m.toMatchResult().hasMatch());
    expect(IllegalStateException.class, () -> m.start("name"));
    expect(UnsupportedOperationException.class, () -> p.namedGroups().put("x", 3));
    expect(UnsupportedOperationException.class, () -> m.namedGroups().remove("id"));
    expect(UnsupportedOperationException.class, () -> Pattern.compile("").namedGroups().clear());
    expect(NullPointerException.class, () -> p.namedGroups().get(null));
    check(p.asMatchPredicate().test("hello42") && !p.asMatchPredicate().test("42hello"));
    check(Pattern.compile("(?<repeat>.)\\k<repeat>").asMatchPredicate().test("xx"));
    System.out.println("groups|backreference|readonly|predicate");

    check(m.find() && m.hasMatch());
    MatchResult snap = m.toMatchResult();
    check(!(snap instanceof Matcher) && snap.hasMatch());
    check(m.find() && m.start("id") == -1 && m.group("id") == null);
    check(snap.start("name") == 0 && snap.end("id") == 4 && snap.group("id").equals("12"));
    check(!m.find() && !m.hasMatch());
    check(snap.group().equals("ab12") && snap.namedGroups().equals(p.namedGroups()));
    expect(IllegalArgumentException.class, () -> snap.group("bad"));
    System.out.println("snapshot|independent|optional|unmatched");
    m.reset();
    StringBuilder b = new StringBuilder("prefix:");
    while (m.find()) check(m.appendReplacement(b, "<${name}:$2>") == m);
    check(m.appendTail(b) == b && b.toString().equals("prefix:<ab:12> <cd:>"));
    m.reset("1ab2-3");
    check(m.find());
    StringBuilder dollar = new StringBuilder();
    m.appendReplacement(dollar, Matcher.quoteReplacement("$\\") + "$12");
    check(m.appendTail(dollar).toString().equals("1$\\ab2-3"));
    check(m.reset().find());
    StringBuilder bad = new StringBuilder("prefix");
    expect(IllegalArgumentException.class, () -> m.appendReplacement(bad, "invalid$"));
    check(bad.toString().equals("prefix"));
    System.out.println("builder|identity|groups|escaping|tail");

    m.reset("ab12 cd");
    String all = m.replaceAll(r -> {
      check(r == m && r.hasMatch());
      return r.group("name").toUpperCase(java.util.Locale.ROOT) + "[$2]";
    });
    check(all.equals("AB[12] CD[]") && !m.hasMatch());
    String first = m.replaceFirst(r -> "[$1]");
    check(first.equals("[ab] cd") && m.hasMatch());
    check(m.reset("!").replaceAll(r -> { throw new AssertionError(); }).equals("!"));
    expect(NullPointerException.class, () -> m.replaceAll((java.util.function.Function<MatchResult,String>)null));
    System.out.println("replace|first|all|nomatch|null");

    m.reset("x1 y2 z3");
    Stream<MatchResult> stream = m.results();
    check(!m.hasMatch());
    List<MatchResult> values = stream.toList();
    check(values.size() == 3 && values.get(0).group().equals("x1") && values.get(2).group("id").equals("3"));
    check(m.reset().find() && m.results().findFirst().get().group().equals("y2"));
    check(m.group().equals("y2"));
    check(Pattern.compile("").matcher("ab").results().count() == 3);
    System.out.println("stream|lazy|snapshots|shortcircuit|zero-width");

    expect(ConcurrentModificationException.class, () -> m.replaceAll(r -> { m.reset(); return "x"; }));
    expect(ConcurrentModificationException.class, () -> m.replaceFirst(r -> { m.find(); return "x"; }));
    expect(ConcurrentModificationException.class, () -> m.reset().results().forEach(r -> m.reset()));
    System.out.println("mutation|reject-replacer|reject-consumer");
  }
}
