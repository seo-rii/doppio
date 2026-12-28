import java.text.ListFormat;
import java.util.Locale;
import java.util.TreeMap;

/** Public locale data, in stable order independent of hash table iteration order. */
public final class ListFormatSnapshot {
  public static void main(String[] args) throws Exception {
    TreeMap<String, Locale> locales = new TreeMap<>();
    for (Locale locale : ListFormat.getAvailableLocales()) {
      String tag = locale.toLanguageTag();
      if (!Locale.forLanguageTag(tag).equals(locale)) {
        // Legacy Norwegian Nynorsk shares its language tag with nn-NO.
        if (!locale.toString().equals("no_NO_NY")) throw new AssertionError(locale);
        tag = "no-NO-x-lvariant-NY";
      }
      if (locales.put(tag, locale) != null) throw new AssertionError(tag);
    }

    for (String tag : locales.keySet()) {
      Locale locale = locales.get(tag);
      for (ListFormat.Type type : ListFormat.Type.values()) {
        for (ListFormat.Style style : ListFormat.Style.values()) {
          ListFormat format = ListFormat.getInstance(locale, type, style);
          if (!format.getLocale().equals(locale)) throw new AssertionError(tag);
          System.out.println(tag + "\t" + String.join("\t", format.getPatterns()));
          if (args.length > 0) {
            for (int count = 1; count <= 6; count++) {
              String value = format.format(java.util.List.of("v0", "v1", "v2", "v3", "v4", "v5").subList(0, count));
              java.text.ParsePosition pos = new java.text.ParsePosition(0);
              System.out.println(value + "\t" + format.parseObject(value, pos)
                  + "\t" + pos.getIndex() + "\t" + pos.getErrorIndex());
            }
          }
        }
      }
    }
    if (args.length > 0) {
      serialized(ListFormat.getInstance(Locale.KOREA, ListFormat.Type.STANDARD, ListFormat.Style.FULL));
      serialized(ListFormat.getInstance(new String[]{"start{0}!{1}", "{0}:{1}", "{0}-{1}end", "", ""}));
      serialized(ListFormat.getInstance(new String[]{"{0},{1}", "{0} {1}", "{0}{1}{0}{1}", "a{0}b{1}", ""}));
    }
  }

  private static void serialized(ListFormat format) throws Exception {
    java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
    try (java.io.ObjectOutputStream out = new java.io.ObjectOutputStream(bytes)) {
      out.writeObject(format);
    }
    System.out.println(java.util.Base64.getEncoder().encodeToString(bytes.toByteArray()));
    try (java.io.ObjectInputStream in = new java.io.ObjectInputStream(
        new java.io.ByteArrayInputStream(bytes.toByteArray()))) {
      ListFormat restored = (ListFormat) in.readObject();
      if (!format.equals(restored) || format.hashCode() != restored.hashCode()) throw new AssertionError();
      String value = restored.format(java.util.List.of("a", "b", "c", "d"));
      System.out.println(value + "\t" + restored.parse(value));
    }
  }
}
