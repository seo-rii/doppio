package classes.modern_test;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.reflect.Modifier;
import java.util.List;
import java.util.function.Function;

public final class CoreText {
  private static void check(boolean condition, String id) {
    if (!condition) throw new AssertionError(id);
  }
  private static void reject(Class<? extends Throwable> type, Runnable action) {
    try {
      action.run();
      throw new AssertionError("missing " + type.getName());
    } catch (Throwable actual) {
      if (actual.getClass() != type) throw new AssertionError(actual);
    }
  }

  private static void whitespace() {
    String first = new String("\u00a0\u2007\u202f\ufeff\u180e");
    check(!first.isBlank() && first.strip() == first && first.stripLeading() == first && first.stripTrailing() == first,
        "non-breaking spaces");
    String spaces = "\t\034 \u1680\u2000\u2006\u2008\u2028\u2029\u205f\u3000";
    check(spaces.isBlank() && spaces.strip().isEmpty(), "whitespace");
    check((spaces + first + spaces).strip().equals(first), "strip");
    check((spaces + first + spaces).stripLeading().equals(first + spaces), "leading");
    check((spaces + first + spaces).stripTrailing().equals(spaces + first), "trailing");
    check("a\r\nb\rc\n\n".lines().toList().equals(List.of("a", "b", "c", "")), "lines");
    check("".lines().findFirst().isEmpty(), "empty");
    check("\u2028a\u2029".lines().count() == 1, "line delimiter");
    check("a\r\nb".indent(2).equals("  a\n  b\n"), "pad");
    check("\t \u2007x\n \u3000b".indent(Integer.MIN_VALUE).equals("\u2007x\nb\n"), "minimum");
    check("   a  \r\n  b \r ".stripIndent().equals("  a\n b\n"), "last indent");
    check(" \u2007x \r\n  b\t\n".stripIndent().equals(" \u2007x\n  b\n"), "terminated");
    check("\n   \n\t".stripIndent().equals("\n\n"), "blank lines");
    System.out.println("TEXT|whitespace=java|lines=crlf|indent=min|stripIndent=last");
  }

  private static void transforms() throws Throwable {
    String source = new String("a\ud83d\ude42");
    check(source.repeat(1) == source && source.repeat(0).isEmpty() && source.repeat(3).equals(source + source + source),
        "repeat");
    reject(IllegalArgumentException.class, () -> "".repeat(-1));
    reject(OutOfMemoryError.class, () -> "ab".repeat(Integer.MAX_VALUE));
    check("\\b\\t\\n\\f\\r\\s\\\\\\\"\\'".translateEscapes().equals("\b\t\n\f\r \\\"'"), "escapes");
    check("\\377\\400\\07x\\\r\nz\\\rw\\\n".translateEscapes().equals("\u00ff 0\007xzw"), "octal");
    reject(IllegalArgumentException.class, () -> "\\u0041".translateEscapes());
    reject(IllegalArgumentException.class, () -> "bad\\".translateEscapes());
    reject(IllegalArgumentException.class, () -> "\\8".translateEscapes());
    check("%s/%s".formatted("a", "b").equals("a/b"), "formatted");
    check(source.transform(Function.identity()) == source && source.transform(x -> null) == null, "identity");
    reject(NullPointerException.class, () -> source.transform(null));
    var transform = String.class.getMethod("transform", Function.class);
    check(transform.getTypeParameters().length == 1 && String.class.getMethod("formatted", Object[].class).isVarArgs(),
        "metadata");
    check(transform.invoke(source, Function.identity()) == source, "reflection");
    var repeat = MethodHandles.lookup().findVirtual(String.class, "repeat", MethodType.methodType(String.class, int.class));
    check(((String) repeat.invokeExact(source, 2)).equals(source + source), "handle");
    System.out.println("TRANSFORM|repeat=checked|octal=bounded|escapeErrors=3|invoke=direct,reflection,handle");
  }

  private static void boundaries() {
    String value = "A\ud83d\ude42\ud800x\udc00";
    check(value.codePointCount(0, value.length()) == 5 && value.codePointAt(1) == 0x1f642, "pair");
    check(value.indexOf(0x1f642,1,2) == -1 && value.indexOf(0x1f642,1,3) == 1, "half pair");
    check(value.indexOf("\ude42",2,3) == 2 && value.indexOf("",3,3) == 3 && value.indexOf(0x110000,0,6) == -1, "range");
    reject(StringIndexOutOfBoundsException.class, () -> value.indexOf('A',0,Integer.MAX_VALUE));
    reject(StringIndexOutOfBoundsException.class, () -> value.indexOf("A",3,1));
    reject(NullPointerException.class, () -> value.indexOf(null,-1,8));
    char[] chars = value.toCharArray();
    check(Character.codePointAt(chars,1,2) == 0xd83d && Character.codePointBefore(chars,3,2) == 0xde42, "limits");
    check(Character.offsetByCodePoints(chars,0,chars.length,3,-1) == 1, "backward");
    check(Character.toString(0xd800).equals("\ud800"), "unpaired surrogate");
    reject(IllegalArgumentException.class, () -> Character.toString(-1));
    reject(IndexOutOfBoundsException.class, () -> Character.codePointAt(chars,2,2));
    String upper = Character.toString(0x10400), lower = Character.toString(0x10428);
    check(upper.equalsIgnoreCase(lower) && upper.compareToIgnoreCase(lower) == 0, "supplementary case");
    check(String.CASE_INSENSITIVE_ORDER.compare(upper, lower) == 0, "case comparator");
    check(upper.regionMatches(true,0,lower,0,2) && !upper.regionMatches(true,1,lower,1,1), "slice boundary");
    check(!upper.regionMatches(false,0,lower,0,2) && upper.regionMatches(true,3,lower,3,-1), "range and mode");
    check("K".equalsIgnoreCase("\u212a") && "\u03c2".equalsIgnoreCase("\u03c3"), "fold");
    reject(NullPointerException.class, () -> upper.regionMatches(true,0,null,0,0));
    System.out.println("RANGE|utf16=6|points=5|splitPair=bounded|errorOrder=nullFirst|case=supplementary");
  }

  private static void names() {
    int[] points = {0,10,0x41,0x391,0x3400,0x4e00,0xac00,0xd800,0xe002,0x10000,0x1f600,0x105c0,0x1fae9};
    int count = 0;
    for (int cp : points) {
      String name = Character.getName(cp);
      if (name != null) {
        check(Character.codePointOf(name) == cp, "round trip");
        count++;
      }
    }
    check(Character.getName(0x10ffff) == null && Character.codePointOf("  latin capital letter a\t") == 65, "trim");
    check(Character.codePointOf("CJK UNIFIED IDEOGRAPHS 4e00") == 0x4e00, "block");
    reject(NullPointerException.class, () -> Character.codePointOf(null));
    reject(IllegalArgumentException.class, () -> Character.codePointOf("CJK UNIFIED IDEOGRAPHS 04E00"));
    reject(IllegalArgumentException.class, () -> Character.codePointOf("U+0041"));
    reject(IllegalArgumentException.class, () -> Character.getName(-1));
    reject(IllegalArgumentException.class, () -> Character.getName(0x110000));
    System.out.println("NAMES|inverse=" + count + "|todhri=" + Character.getName(0x105c0)
        + "|face=" + Character.getName(0x1fae9) + "|rejected=5");
  }

  private static void emoji() throws Exception {
    int checksum = 1;
    for (int cp : new int[]{-1,0x23,0x30,0x41,0xa9,0x200d,0x20e3,0x2600,0x2764,0xfe0f,0x1f1e6,
        0x1f3fb,0x1f44d,0x1f600,0x1fae9,0xe007f,0x10ffff,0x110000}) {
      int flags = (Character.isEmoji(cp) ? 1 : 0) | (Character.isEmojiPresentation(cp) ? 2 : 0)
          | (Character.isEmojiModifier(cp) ? 4 : 0) | (Character.isEmojiModifierBase(cp) ? 8 : 0)
          | (Character.isEmojiComponent(cp) ? 16 : 0) | (Character.isExtendedPictographic(cp) ? 32 : 0);
      checksum = checksum * 31 + flags;
    }
    var method = Character.class.getMethod("isEmoji", int.class);
    check(method.getModifiers() == (Modifier.PUBLIC | Modifier.STATIC) && (Boolean)method.invoke(null,0x1f600), "emoji API");
    System.out.println("EMOJI|probes=18|predicates=6|checksum=" + checksum);
  }

  public static void main(String[] args) throws Throwable {
    whitespace();
    transforms();
    boundaries();
    names();
    emoji();
  }
}
