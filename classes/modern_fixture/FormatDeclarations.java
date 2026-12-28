package classes.modern_test;

import java.text.*;
import java.time.*;
import java.time.chrono.*;
import java.time.format.*;
import java.util.*;

public class FormatDeclarations {
  public static void main(String[] args) throws Exception {
    DecimalFormatSymbols symbols = DecimalFormatSymbols.getInstance(Locale.US);
    System.out.println(symbols.getLocale() + "|" + symbols.getMonetaryGroupingSeparator());
    symbols.setMonetaryGroupingSeparator('_');
    System.out.println(symbols.getGroupingSeparator() + "|" + symbols.getMonetaryGroupingSeparator());
    System.out.println(NumberFormat.Field.PREFIX + "|" + NumberFormat.Field.SUFFIX);
    for (NumberFormat.Style style : NumberFormat.Style.values()) {
      NumberFormat compact = NumberFormat.getCompactNumberInstance(Locale.US,style);
      for (int n : new int[]{123,1200,2500,9800,1000000}) {
        String text = compact.format(n);
        System.out.println(text + "|" + compact.parse(text));
      }
    }
    LocalDateTime dt = LocalDateTime.of(2024,3,9,14,3,6);
    for (String pattern : new String[]{"yMd","yMMMd","yMMMMd","yMMMEd","Md","Hm","Hms","hm","hms","yMdHm"}) {
      System.out.println(pattern + "|" + DateTimeFormatterBuilder.getLocalizedDateTimePattern(pattern,
          IsoChronology.INSTANCE,Locale.US) + "|" + DateTimeFormatter.ofLocalizedPattern(pattern)
          .localizedBy(Locale.US).format(dt));
    }
    System.out.println(DateTimeFormatter.ISO_DATE.localizedBy(Locale.forLanguageTag("en-US-u-ca-japanese")).getChronology());
    DateTimeFormatter f = new DateTimeFormatterBuilder().appendDayPeriodText(TextStyle.FULL).toFormatter(Locale.US);
    for (int h : new int[]{0,4,7,12,15,19,22}) System.out.println(f.format(LocalTime.of(h,0)));
    ZoneId zone = ZoneId.of("America/Los_Angeles");
    System.out.println(new DateTimeFormatterBuilder().appendGenericZoneText(TextStyle.FULL)
        .toFormatter(Locale.US).format(dt.atZone(zone)));
  }
}
