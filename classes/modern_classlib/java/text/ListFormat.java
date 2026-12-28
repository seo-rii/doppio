package java.text;

import java.io.IOException;
import java.io.InvalidObjectException;
import java.io.ObjectInputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.ResourceBundle;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** A locale-specific list of messages, with independent two- and three-item forms. */
public final class ListFormat extends Format {
  private static final long serialVersionUID = 5272525550078071946L;

  public enum Type { STANDARD, OR, UNIT }
  public enum Style { FULL, SHORT, NARROW }

  private final Locale locale;
  private final String[] patterns;
  private transient Pattern first;
  private transient String separator;
  private transient Pattern last;

  private ListFormat(Locale locale, String[] values) {
    this.locale = locale;
    this.patterns = values.clone();
    initialize();
  }

  private static void require(String value, String regex, String name) {
    if (!value.matches(regex)) throw new IllegalArgumentException(name + " is incorrect: " + value);
  }

  private void initialize() {
    if (patterns.length != 5) throw new IllegalArgumentException("Pattern array length should be 5");
    for (String pattern : patterns) {
      if (pattern == null) throw new IllegalArgumentException("patterns array contains one or more null elements");
    }
    String start = patterns[0], middle = patterns[1], end = patterns[2];
    String pair = "\\{0\\}.*\\{1\\}";
    require(start, ".*" + pair, "start pattern");
    require(middle, pair, "middle pattern");
    require(end, pair + ".*", "end pattern");
    String prefix = start.substring(0, start.indexOf("{0}"));
    String afterFirst = start.substring(prefix.length() + 3, start.length() - 3);
    int finalMarker = end.indexOf("{1}");
    first = Pattern.compile(prefix + "(.+?)" + afterFirst);
    separator = middle.substring(3, middle.length() - 3);
    last = Pattern.compile(end.substring(3, finalMarker) + "(.+?)" + end.substring(finalMarker + 3));
    if (patterns[3].isEmpty()) patterns[3] = prefix + end;
    else require(patterns[3], ".*" + pair + ".*", "pattern for two");
    if (patterns[4].isEmpty()) patterns[4] = expand(3);
    else require(patterns[4], ".*" + pair + ".*\\{2\\}.*", "pattern for three");
  }

  public static Locale[] getAvailableLocales() {
    Locale[] locales = new Locale[DoppioListPatterns.TAGS.length];
    for (int i = 0; i < locales.length; i++) {
      locales[i] = Locale.forLanguageTag(DoppioListPatterns.TAGS[i]);
    }
    return locales;
  }

  public static ListFormat getInstance() {
    return getInstance(Locale.getDefault(Locale.Category.FORMAT), Type.STANDARD, Style.FULL);
  }

  private static int find(Locale locale) {
    String tag = locale.toLanguageTag();
    if (tag.equals("nn-NO") && locale.getVariant().equals("NY")) tag = "no-NO-x-lvariant-NY";
    return Arrays.binarySearch(DoppioListPatterns.TAGS, tag);
  }

  public static ListFormat getInstance(Locale locale, Type type, Style style) {
    int index = find(locale);
    if (index < 0) {
      ResourceBundle.Control control = ResourceBundle.Control.getControl(ResourceBundle.Control.FORMAT_DEFAULT);
      for (Locale fallback : control.getCandidateLocales("ListFormat", locale)) {
        index = find(fallback);
        if (index >= 0) break;
      }
    }
    int group = DoppioListPatterns.GROUPS[index];
    int row = DoppioListPatterns.INDICES[group][type.ordinal() * 3 + style.ordinal()];
    return new ListFormat(locale, DoppioListPatterns.PATTERNS[row]);
  }

  public static ListFormat getInstance(String[] patterns) {
    return new ListFormat(Locale.ROOT, patterns);
  }

  public Locale getLocale() { return locale; }
  public String[] getPatterns() { return patterns.clone(); }

  // Each {0} in a subsequent pattern denotes all preceding elements together.
  private String expand(int count) {
    StringBuilder pattern = new StringBuilder(patterns[0]);
    for (int i = 2; i < count - 1; i++) pattern.append(separator).append('{').append(i).append('}');
    String end = patterns[2];
    int marker = end.indexOf("{1}");
    return pattern.append(end, 3, marker).append('{').append(count - 1).append('}')
      .append(end, marker + 3, end.length()).toString();
  }

  private MessageFormat message(int count) {
    if (count == 0) throw new IllegalArgumentException("There should at least be one input string");
    String pattern = count == 1 ? "{0}" : count <= 3 ? patterns[count + 1] : expand(count);
    return new MessageFormat(pattern, locale);
  }

  private static Object[] items(Object input) {
    Objects.requireNonNull(input);
    if (input instanceof List<?>) return ((List<?>) input).toArray();
    if (input instanceof Object[]) return (Object[]) input;
    throw new IllegalArgumentException("The object to format should be a List<Object> or an Object[]");
  }

  public String format(List<String> list) {
    Object[] values = list.toArray();
    return message(values.length).format(values);
  }

  @Override
  public StringBuffer format(Object input, StringBuffer buffer, FieldPosition position) {
    Object[] values = items(input);
    return buffer.append(message(values.length).format(values));
  }

  @Override
  public AttributedCharacterIterator formatToCharacterIterator(Object input) {
    Object[] values = items(input);
    return message(values.length).formatToCharacterIterator(values);
  }

  public List<String> parse(String source) throws ParseException {
    ParsePosition pos = new ParsePosition(0);
    Object parsed = parseObject(source, pos);
    if (parsed == null) throw new ParseException("Cannot parse list", pos.getErrorIndex());
    List<String> result = new ArrayList<>();
    for (Object element : (List<?>) parsed) result.add(String.valueOf(element));
    return Collections.unmodifiableList(result);
  }

  @Override
  public Object parseObject(String source, ParsePosition pos) {
    int offset = pos.getIndex();
    Matcher start = first.matcher(source);
    Object[] parsed = null;
    if (start.find(offset)) {
      // Determine the arity from the middle portion. The ends can use different
      // separators, and the final separator can be identical to an earlier one.
      Matcher end = last.matcher(source);
      int boundary = -1;
      for (boolean found = end.find(offset); found; found = end.find()) boundary = end.start();
      if (boundary >= start.end()) {
        int count = 2 + source.substring(start.end(), boundary).split(separator).length;
        parsed = new MessageFormat(expand(count), locale).parse(source, pos);
      }
    }
    if (parsed == null) parsed = message(2).parse(source, pos);
    if (parsed == null) parsed = message(3).parse(source, pos);
    if (parsed == null) {
      parsed = new Object[] {source.substring(offset)};
      pos.setIndex(source.length());
    }
    pos.setErrorIndex(-1);
    return Arrays.asList(parsed);
  }

  @Override
  public boolean equals(Object other) {
    if (!(other instanceof ListFormat)) return false;
    ListFormat that = (ListFormat) other;
    return locale.equals(that.locale) && Arrays.equals(patterns, that.patterns);
  }

  @Override
  public int hashCode() { return Objects.hash(locale, Arrays.hashCode(patterns)); }

  @Override
  public String toString() {
    return "ListFormat [locale: \"" + locale.getDisplayName() + "\", start: \"" + patterns[0] +
      "\", middle: \"" + patterns[1] + "\", end: \"" + patterns[2] + "\", two: \"" +
      patterns[3] + "\", three: \"" + patterns[4] + "\"]" + System.lineSeparator();
  }

  private void readObject(ObjectInputStream stream) throws IOException, ClassNotFoundException {
    stream.defaultReadObject();
    try {
      Objects.requireNonNull(locale);
      initialize();
    } catch (RuntimeException invalid) {
      throw (InvalidObjectException) new InvalidObjectException("Invalid list format").initCause(invalid);
    }
  }
}
