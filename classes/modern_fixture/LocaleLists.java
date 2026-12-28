package classes.modern_test;

import java.text.AttributedCharacterIterator;
import java.text.FieldPosition;
import java.text.ListFormat;
import java.text.MessageFormat;
import java.text.ParsePosition;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import static java.text.ListFormat.Style.*;
import static java.text.ListFormat.Type.*;

public class LocaleLists {
  static void check(boolean result) {
    if (!result) throw new AssertionError();
  }

  static void locales() throws Exception {
    String[] samples = {"en-US", "en-GB", "de", "es", "fr-CA", "ja-JP", "ko-KR",
      "zh-Hant-TW", "ar", "mi-NZ", "hi", "nn-NO", "fr-FR-u-nu-latn", "xy-XY", "und"};
    int data = 1, values = 1, parsed = 1;
    List<String> sample = Arrays.asList("aa", "bb", "cc", "dd", "ee");
    for (String tag : samples) {
      Locale locale = Locale.forLanguageTag(tag);
      for (ListFormat.Type type : ListFormat.Type.values()) {
        for (ListFormat.Style style : ListFormat.Style.values()) {
          ListFormat formatter = ListFormat.getInstance(locale, type, style);
          check(formatter.getLocale().equals(locale));
          data = 31 * data + Arrays.hashCode(formatter.getPatterns());
          for (int i = 1; i <= sample.size(); i++) {
            String text = formatter.format(sample.subList(0, i));
            values = 31 * values + text.hashCode();
            parsed = 31 * parsed + formatter.parse(text).hashCode();
          }
        }
      }
    }
    System.out.println("LOCALES|sets=135|data=" + data + "|values=" + values + "|parsed=" + parsed);
    Locale[] supported = ListFormat.getAvailableLocales();
    check(supported.length == 1158 && Arrays.asList(supported).contains(Locale.KOREA));
    supported[0] = null;
    check(ListFormat.getAvailableLocales()[0] != null);
    Locale.setDefault(Locale.Category.FORMAT, Locale.US);
    ListFormat fmt = ListFormat.getInstance();
    check(fmt.equals(ListFormat.getInstance(Locale.US, STANDARD, FULL)));
    check(fmt.format(List.of("a","b","c")).equals("a, b, and c"));
    System.out.println("DEFAULT|en-US|locales=1158|array=defensive");
  }

  static void patterns() throws Exception {
    String[] input = {"start{0}!{1}", "{0}:{1}", "{0}-{1}end", "", ""};
    ListFormat f = ListFormat.getInstance(input);
    ListFormat copy = ListFormat.getInstance(input);
    input[0] = "changed";
    String[] output = f.getPatterns();
    check(output[3].equals("start{0}-{1}end") && output[4].equals("start{0}!{1}-{2}end"));
    output[1] = "changed";
    check(f.equals(copy) && f.getLocale().equals(Locale.ROOT) && f.hashCode() == copy.hashCode());
    check(f.format(List.of("a")).equals("a"));
    check(f.format(List.of("a", "b", "c", "d")).equals("starta!b:c-dend"));
    ParsePosition pos = new ParsePosition(2);
    Object list = f.parseObject("xxstarta!b:c-dend!", pos);
    check(pos.getIndex() == 17 && pos.getErrorIndex() == -1 && list.equals(List.of("a","b","c","d")));
    check(f.parse("plain text").equals(List.of("plain text")));
    check(f.parse("").equals(List.of("")));
    try {
      f.parse("starta-bend").add("x");
      throw new AssertionError();
    } catch (UnsupportedOperationException expected) {}
    System.out.println("CUSTOM|defaults=2|offset=17|unmodifiable=true|copies=true");

    ListFormat g = ListFormat.getInstance(new String[]{
      "{0}a{1}", "{0}b{1}", "{0}c{1}", "{0}x{1}", "{0}y{1}z{2}"});
    check(g.format(List.of("1","2","3")).equals("1y2z3"));
    check(g.parse("1a2c3").equals(List.of("1","2","3")));
    check(g.parse("1y2z3").equals(List.of("1","2","3")));
    check(g.parse("1x2x3").equals(List.of("1","2x3")));
    System.out.println("PARSE|expanded=true|shortforms=2|ambiguous=first");
  }

  static void objects() {
    ListFormat f = ListFormat.getInstance(Locale.US, STANDARD, FULL);
    StringBuffer b = new StringBuffer(">");
    FieldPosition field = new FieldPosition(MessageFormat.Field.ARGUMENT);
    check(f.format(new Object[]{"A", null, 7}, b, field) == b);
    check(b.toString().equals(">A, null, and 7") && field.getEndIndex() == 0);
    AttributedCharacterIterator it = f.formatToCharacterIterator(new String[]{"one", "two"});
    check(it.first() == 'o' && Integer.valueOf(0).equals(it.getAttribute(MessageFormat.Field.ARGUMENT)));
    check(it.last() == 'o' && Integer.valueOf(1).equals(it.getAttribute(MessageFormat.Field.ARGUMENT)));
    System.out.println("OBJECTS|array=true|null=true|fields=2");
    try {
      f.format(List.of());
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    try {
      f.format(new int[] {1,2});
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    try {
      ListFormat.getInstance(new String[4]);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    for (int i = 0; i < 5; i++) {
      String[] input = f.getPatterns();
      input[i] = "invalid";
      try {
        ListFormat.getInstance(input);
        throw new AssertionError();
      } catch (IllegalArgumentException expected) {}
    }
    System.out.println("INVALID|empty=1|kind=1|length=1|patterns=5");
  }

  public static void main(String[] args) throws Exception {
    patterns();
    objects();
    locales();
  }
}
