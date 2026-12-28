package classes.modern_test;

import java.util.Arrays;
import java.util.IllformedLocaleException;
import java.util.Locale;
import java.util.Locale.IsoCountryCode;
import java.util.Set;
import java.util.TreeSet;

public final class LocaleIdentifiers {
  private static void check(boolean condition) {
    if (!condition) throw new AssertionError();
  }

  public static void main(String[] args) {
    check(Locale.of("EN") == Locale.ENGLISH);
    check(Locale.of("en", "us") == Locale.US);
    check(Locale.of("", "", "") == Locale.ROOT);
    check(Locale.of("pt", "br", "DIALECT").toString().equals("pt_BR_DIALECT"));
    check(Locale.of("ty@").getLanguage().equals("ty@"));
    check(Locale.of("ja", "JP", "JP").getUnicodeLocaleType("ca").equals("japanese"));
    check(Locale.of("th", "TH", "TH").getUnicodeLocaleType("nu").equals("thai"));
    try { Locale.of(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { Locale.of("en", null); throw new AssertionError(); } catch (NullPointerException expected) {}
    try { Locale.of("en", "AU", null); throw new AssertionError(); } catch (NullPointerException expected) {}
    System.out.println("FACTORIES|identity|case|variant|compatibility|null");

    for (String pair : new String[]{"he:iw", "yi:ji", "id:in"}) {
      String code = pair.substring(0, 2);
      Locale locale = Locale.of(pair.substring(3));
      check(locale.equals(Locale.of(code)));
      check(locale.getLanguage().equals(code) && locale.toString().equals(code));
      check(locale.toLanguageTag().equals(code));
    }
    System.out.println("ALIASES|he|yi|id");

    String[] valid = {"EN-us", "Iw-iL", "zh-CmN-hANs-cN", "eN-lAtN-uS-vAriaNT", "de-CH-1901",
        "ES-419", "en-ABC-deF-GHi-LATN-uS-foOob", "x-CUSTOM", "EN-U-Nu-THAI-ca-BUDDHIST",
        "en-US-x-lvariant-AaBbC", "en-X-LVARIANT-MiXeD", "en-a-bB-a-CC", "en-US-1899-1899",
        "SGN-be-fr", "EN-gb-OED", "i-KLingOn", "ZH-HAKKA", "zh-miN-NaN", "aRT-LOJBAN"};
    StringBuilder folded = new StringBuilder("FOLD");
    for (String tag : valid) folded.append('|').append(Locale.caseFoldLanguageTag(tag));
    System.out.println(folded);

    StringBuilder errors = new StringBuilder("MALFORMED");
    for (String tag : new String[]{"", "EN_US", "e", "x", "en-US-foo", "en-", "en--GB", "en-a-A", "en-u-x"}) {
      try { Locale.caseFoldLanguageTag(tag); throw new AssertionError(tag); }
      catch (IllformedLocaleException expected) { errors.append('|').append(expected.getErrorIndex()); }
    }
    try { Locale.caseFoldLanguageTag(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    System.out.println(errors);

    check(IsoCountryCode.values().length == 3 && IsoCountryCode.class.getDeclaringClass() == Locale.class);
    check(IsoCountryCode.valueOf("PART3") == IsoCountryCode.PART3);
    try { Locale.getISOCountries(null); throw new AssertionError(); } catch (NullPointerException expected) {}
    String[] old = Locale.getISOCountries();
    check(new TreeSet<>(Arrays.asList(old)).equals(Locale.getISOCountries(IsoCountryCode.PART1_ALPHA2)));
    old[0] = "ZZ";
    check(!Arrays.asList(Locale.getISOCountries()).contains("ZZ"));
    for (IsoCountryCode kind : IsoCountryCode.values()) {
      Set<String> codes = Locale.getISOCountries(kind);
      check(codes == Locale.getISOCountries(kind));
      try { codes.add("ZZ"); throw new AssertionError(); } catch (UnsupportedOperationException expected) {}
      System.out.println(kind + "|" + codes.size() + "|" + String.join(",", new TreeSet<>(codes)));
    }

    Locale[] locales = Locale.getAvailableLocales();
    Locale[] stream = Locale.availableLocales().toArray(Locale[]::new);
    check(locales.length != 0 && Arrays.equals(stream, locales));
    check(Arrays.asList(stream).contains(Locale.US));
    check(Locale.availableLocales().count() == stream.length);
    System.out.println("AVAILABLE|provider-order|repeat");
  }
}
