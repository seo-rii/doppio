package java.util;

import java.util.stream.Stream;

/** Entry points for the locale overlay. Keep the provider inventory and
 * the canonical locale cache of the installed runtime. */
public final class DoppioLocale {
  private DoppioLocale() {}

  public static String language(String code) {
    if (!code.equals("iw") && !code.equals("ji") && !code.equals("in")) return code;
    if (Boolean.getBoolean("java.locale.useOldISOCodes")) return code;
    return code.equals("iw") ? "he" : code.equals("ji") ? "yi" : "id";
  }

  static Stream<Locale> availableLocales() {
    return Arrays.stream(Locale.getAvailableLocales());
  }

  static Set<String> getISOCountries(Locale$IsoCountryCode kind) {
    return kind.countries();
  }

  public static String caseFoldLanguageTag(String tag) {
    // Validate without losing the spelling or order of subtags. A round
    // trip through Locale would canonicalize aliases and sort extensions.
    try {
      new Locale.Builder().setLanguageTag(tag);
    } catch (IllformedLocaleException ex) {
      if (!"21".equals(System.getProperty("doppio.java.release"))) throw ex;
      String message = ex.getMessage();
      int index = message.lastIndexOf(" [at index ");
      throw new IllformedLocaleException("Ill formed tag: " + (index < 0 ? message : message.substring(0, index)));
    }
    String lower = tag.toLowerCase(Locale.ROOT);
    switch (lower) {
      case "en-gb-oed": return "en-GB-oed";
      case "sgn-be-fr": return "sgn-BE-FR";
      case "sgn-be-nl": return "sgn-BE-NL";
      case "sgn-ch-de": return "sgn-CH-DE";
      case "art-lojban": case "zh-guoyu": case "zh-hakka": case "zh-xiang":
        return lower;
    }
    String[] parts = tag.split("-");
    parts[0] = parts[0].toLowerCase(Locale.ROOT);
    int i = 1;
    if (parts[0].length() > 1) {
      while (i < parts.length && parts[i].length() == 3 && !Character.isDigit(parts[i].charAt(0))) {
        parts[i] = parts[i].toLowerCase(Locale.ROOT);
        i++;
      }
      if (i < parts.length && parts[i].length() == 4 && !Character.isDigit(parts[i].charAt(0))) {
        parts[i] = Character.toUpperCase(parts[i].charAt(0)) + parts[i].substring(1).toLowerCase(Locale.ROOT);
        i++;
      }
      if (i < parts.length && (parts[i].length() == 2 || parts[i].length() == 3)) {
        parts[i] = parts[i].toUpperCase(Locale.ROOT);
        i++;
      }
      // Preserve variant spelling, then lowercase the extension sequence.
      while (i < parts.length && parts[i].length() > 1) i++;
    }
    for (; i < parts.length; i++) {
      if (parts[i].equals("lvariant")) break;
      parts[i] = parts[i].toLowerCase(Locale.ROOT);
    }
    return String.join("-", parts);
  }
}
