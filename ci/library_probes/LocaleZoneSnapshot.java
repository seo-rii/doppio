import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.zone.ZoneRulesException;
import java.util.*;

/** Use the locked CLDR provider to enumerate keys, then resolve each via the public formatter. */
public class LocaleZoneSnapshot {
  public static void main(String[] args) {
    var aliases = new sun.util.cldr.CLDRBaseLocaleDataMetaInfo().tzCanonicalIDs();
    for (String key : new TreeSet<>(aliases.keySet())) {
      if (!key.matches("[a-z0-9]{3,8}")) continue;
      Locale locale = new Locale.Builder().setUnicodeLocaleKeyword("tz",key).build();
      try {
        ZoneId zone = DateTimeFormatter.ISO_DATE.localizedBy(locale).getZone();
        if (zone != null) System.out.println(key + "\t" + zone.getId());
      } catch (ZoneRulesException e) {
        if (!"Etc/Unknown".equals(aliases.get(key))) throw e;
        System.out.println(key + "\tEtc/Unknown");
      }
    }
  }
}
