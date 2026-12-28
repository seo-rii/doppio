package java.util;

/** Country code sets are cached independently, as obtaining alpha-3 codes
 * requires consulting the retained locale data for each country. */
public enum Locale$IsoCountryCode {
  PART1_ALPHA2 {
    Set<String> codes() { return Set.of(Locale.getISOCountries()); }
  },
  PART1_ALPHA3 {
    Set<String> codes() {
      String[] countries = Locale.getISOCountries();
      for (int i = 0; i < countries.length; ++i) {
        countries[i] = new Locale("", countries[i]).getISO3Country();
      }
      return Set.of(countries);
    }
  },
  PART3 {
    Set<String> codes() {
      // ISO 3166-3 four-letter identifiers for withdrawn country codes.
      return Set.of("AIDJ", "ANHH", "BQAQ", "BUMM", "BYAA", "CSHH", "CSXX", "CTKI",
          "DDDE", "DYBJ", "FQHH", "FXFR", "GEHH", "HVBF", "JTUM", "MIUM", "NHVU",
          "NQAQ", "NTHH", "PCHH", "PUUM", "PZPA", "RHZW", "SKIN", "SUHH", "TPTL",
          "VDVN", "WKUM", "YDYE", "YUCS", "ZRCD");
    }
  };

  private Set<String> cached;
  abstract Set<String> codes();

  synchronized Set<String> countries() {
    if (cached == null) cached = codes();
    return cached;
  }
}
