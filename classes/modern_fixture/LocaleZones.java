package classes.modern_test;

import java.time.*;
import java.time.chrono.JapaneseChronology;
import java.time.format.DateTimeFormatter;
import java.time.zone.*;
import java.util.*;

public class LocaleZones {
  public static void main(String[] args) {
    DateTimeFormatter base = DateTimeFormatter.ofPattern("uuuu-MM-dd",Locale.US)
        .withChronology(JapaneseChronology.INSTANCE).withZone(ZoneId.of("Asia/Seoul"));
    DateTimeFormatter local = base.localizedBy(Locale.US);
    System.out.println(local.getChronology() + "|" + local.getZone() + "|" + base.getChronology());
    Instant winter = Instant.parse("2025-01-10T08:00:00Z"), summer = Instant.parse("2025-07-10T08:00:00Z");
    for (String key : new String[]{"utc","usnyc","inccu","aumel","clpuq","cyfmg","kzguw","kzksn",
        "mxcjs","ruasf","rubax","rukvx","rurtw","rutof","ruuly","aukns","camtr","unknown"}) {
      Locale locale = Locale.forLanguageTag("en-US-u-tz-" + key);
      ZoneId zone = base.localizedBy(locale).getZone();
      ZoneRules rules = zone.getRules();
      System.out.println(key + "|" + zone + "|" + rules.getOffset(winter) + "|" + rules.getOffset(summer));
    }
    try {
      base.localizedBy(Locale.forLanguageTag("en-US-u-tz-unk"));
      throw new AssertionError();
    } catch (ZoneRulesException expected) { System.out.println("unknown zone"); }
    // Exercise every distinct serialized region, including historical and recurring transitions.
    int checksum = 1;
    for (String id : new TreeSet<>(ZoneRulesProvider.getAvailableZoneIds())) {
      ZoneRules rules = ZoneRulesProvider.getRules(id,false);
      checksum = 31 * checksum + id.hashCode();
      for (long epoch : new long[]{-2208988800L,0L,1735689600L,1751328000L,4102444800L,4118083200L})
        checksum = 31 * checksum + rules.getOffset(Instant.ofEpochSecond(epoch)).getTotalSeconds();
    }
    System.out.println("regional offsets " + checksum);
    System.out.println(ZoneRulesProvider.getVersions("America/Ciudad_Juarez").lastKey() + "|" +
        ZoneRulesProvider.getAvailableZoneIds().size());
  }
}
