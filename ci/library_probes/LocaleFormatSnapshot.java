import java.text.*;
import java.time.LocalTime;
import java.time.chrono.IsoChronology;
import java.time.format.*;
import java.util.*;

/** Extract locale data via public APIs, without reading provider internals. */
public class LocaleFormatSnapshot {
  static String pattern(Locale locale, String skeleton) {
    try {
      return DateTimeFormatterBuilder.getLocalizedDateTimePattern(skeleton,IsoChronology.INSTANCE,locale);
    } catch (java.time.DateTimeException | IllegalArgumentException missing) {
      return "";
    }
  }
  static String compact(String value) {
    StringBuilder pattern = new StringBuilder();
    for (int i = 0; i < value.length(); i++) {
      char ch = value.charAt(i);
      pattern.append(Character.isDigit(ch) ? '0' : ch);
    }
    return pattern.toString();
  }
  public static void main(String[] args) {
    TreeMap<String,Locale> sorted = new TreeMap<>();
    for (Locale locale : Locale.getAvailableLocales()) sorted.put(locale.toLanguageTag(),locale);
    for (var entry : sorted.entrySet()) {
      Locale locale = entry.getValue();
      List<String> data = new ArrayList<>();
      data.add(entry.getKey());
      StringJoiner dates = new StringJoiner("|");
      for (String skeleton : args) dates.add(pattern(locale,skeleton));
      data.add(dates.toString());
      for (TextStyle style : new TextStyle[]{TextStyle.FULL,TextStyle.SHORT,TextStyle.NARROW}) {
        var f = new DateTimeFormatterBuilder().appendDayPeriodText(style).toFormatter(locale);
        StringJoiner periods = new StringJoiner("|");
        for (int hour = 0; hour < 24; hour++) periods.add(f.format(LocalTime.of(hour,30)));
        periods.add(f.format(LocalTime.MIDNIGHT)).add(f.format(LocalTime.NOON));
        data.add(periods.toString());
      }
      for (NumberFormat.Style style : NumberFormat.Style.values()) {
        var fmt = NumberFormat.getCompactNumberInstance(locale,style);
        StringJoiner values = new StringJoiner("|");
        for (long n = 1000; n <= 100000000000000L; n *= 10) values.add(compact(fmt.format(n)));
        data.add(values.toString());
      }
      System.out.println(String.join("\t",data));
    }
  }
}
