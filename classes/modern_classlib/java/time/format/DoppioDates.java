package java.time.format;

import java.time.*;
import java.time.chrono.*;
import java.time.temporal.*;
import java.util.*;
import java.time.format.DateTimeFormatterBuilder.DateTimePrinterParser;
import jdk.internal.doppio.DoppioFormats;

final class DoppioDates {
  private DoppioDates() {}

  static DateTimeFormatter localizedBy(DateTimeFormatter formatter, Locale locale) {
    DateTimeFormatter result = formatter.withLocale(locale).withDecimalStyle(DecimalStyle.of(locale));
    if (locale.getUnicodeLocaleType("ca") != null) result = result.withChronology(Chronology.ofLocale(locale));
    String tz = locale.getUnicodeLocaleType("tz");
    if (tz != null) {
      String[] aliases = {"usnyc","America/New_York","uslax","America/Los_Angeles","uschi","America/Chicago",
          "gblon","Europe/London","frpar","Europe/Paris","jptyo","Asia/Tokyo","krsel","Asia/Seoul","utc","UTC"};
      for (int i = 0; i < aliases.length; i+=2) if (tz.equals(aliases[i])) result = result.withZone(ZoneId.of(aliases[i+1]));
    }
    return result;
  }

  private static void validate(String template) {
    if (template.isEmpty() || !template.matches("G{0,5}y*(Q{1,5}|M{1,5}|L{1,5})?w{0,2}E{0,5}d{0,2}B{0,5}" +
        "(h{1,2}|H{1,2}|j{1,2}|C{1,2})?m{0,2}s{0,2}S{0,9}(v{1,4}|z{1,4})?"))
      throw new IllegalArgumentException("Invalid localized date-time template: " + template);
  }

  static String getLocalizedDateTimePattern(String template, Chronology chronology, Locale locale) {
    Objects.requireNonNull(chronology);
    Objects.requireNonNull(locale);
    validate(template);
    String pattern = DoppioFormats.pattern(locale,template);
    if (pattern.isEmpty()) pattern = DoppioFormats.pattern(locale,template.replaceAll("y+","y")
        .replaceAll("M{3,}","MMM").replaceAll("E+","E").replaceAll("dd","d")
        .replaceAll("HH","H").replaceAll("hh","h").replaceAll("mm","m").replaceAll("ss","s"));
    if (pattern.isEmpty()) throw new DateTimeException("No localized pattern for " + template);
    if (chronology != IsoChronology.INSTANCE && pattern.indexOf('y') >= 0 && pattern.indexOf('G') < 0)
      pattern += " G";
    return pattern;
  }

  static DateTimePrinterParser appendLocalized(String template) {
    validate(template);
    return new DateTimePrinterParser() {
      private DateTimePrinterParser localized(Chronology chronology, Locale locale) {
        String pattern = getLocalizedDateTimePattern(template,chronology,locale);
        return new DateTimeFormatterBuilder().appendPattern(pattern).toFormatter(locale).toPrinterParser(false);
      }
      public boolean format(DateTimePrintContext context, StringBuilder result) {
        Chronology chrono = context.getTemporal().query(TemporalQueries.chronology());
        return localized(chrono == null ? IsoChronology.INSTANCE : chrono,context.getLocale()).format(context,result);
      }
      public int parse(DateTimeParseContext context, CharSequence text, int pos) {
        return localized(context.getEffectiveChronology(),context.getLocale()).parse(context,text,pos);
      }
    };
  }

  static DateTimePrinterParser appendDayPeriodText(TextStyle style) {
    int field = 1 + style.ordinal()/2;
    return new DateTimePrinterParser() {
      public boolean format(DateTimePrintContext context, StringBuilder result) {
        Long hour = context.getValue(ChronoField.HOUR_OF_DAY);
        if (hour == null) return false;
        int h = hour.intValue() % 24;
        TemporalAccessor temporal = context.getTemporal();
        int m = temporal.isSupported(ChronoField.MINUTE_OF_HOUR) ? temporal.get(ChronoField.MINUTE_OF_HOUR) : 0;
        int index = m == 0 && h % 12 == 0 ? 24+h/12 : h;
        result.append(DoppioFormats.values(context.getLocale(),field)[index]);
        return true;
      }
      public int parse(DateTimeParseContext context, CharSequence text, int pos) {
        String[] periods = DoppioFormats.values(context.getLocale(),field);
        int best = -1, length = 0;
        for (int h = 0; h < periods.length; h++) {
          String name = periods[h];
          if (name.length() > length && context.subSequenceEquals(text,pos,name,0,name.length())) {
            best = h;
            length = name.length();
          }
        }
        if (best < 0) return ~pos;
        int hour;
        if (best >= 24) hour = (best-24)*12;
        else {
          int start = best, end = best+1;
          while (end < 24 && periods[best].equals(periods[end])) end++;
          if (start == 0) while (start > -24 && periods[best].equals(periods[start+23])) start--;
          hour = Math.floorMod(Math.floorDiv(start+end,2),24);
        }
        return context.setParsedField(ChronoField.HOUR_OF_DAY,hour,pos,pos+length);
      }
      public String toString() { return "DayPeriod(" + style + ")"; }
    };
  }

  static DateTimePrinterParser appendGenericZoneText(TextStyle style) {
    return appendGenericZoneText(style,Collections.emptySet());
  }
  static DateTimePrinterParser appendGenericZoneText(TextStyle style, Set<ZoneId> preferred) {
    Objects.requireNonNull(style);
    Set<ZoneId> zones = new HashSet<>(preferred);
    return new DateTimePrinterParser() {
      public boolean format(DateTimePrintContext context, StringBuilder result) {
        ZoneId zone = context.getValue(TemporalQueries.zoneId());
        if (zone == null) return false;
        result.append(zone.getDisplayName(style,context.getLocale()));
        return true;
      }
      public int parse(DateTimeParseContext context, CharSequence text, int pos) {
        return new DateTimeFormatterBuilder().appendZoneText(style,zones).toFormatter(context.getLocale())
            .toPrinterParser(false).parse(context,text,pos);
      }
    };
  }
}
