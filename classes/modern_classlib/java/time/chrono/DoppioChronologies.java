package java.time.chrono;

import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.Objects;

/** Default Chronology operations shared with the ISO overrides. */
final class DoppioChronologies {
  private DoppioChronologies() {}

  static long epochSecond(Chronology chronology, int year, int month, int day,
                          int hour, int minute, int second, ZoneOffset offset) {
    Objects.requireNonNull(offset, "zoneOffset");
    LocalTime time = LocalTime.of(hour, minute, second);
    return chronology.date(year, month, day).toEpochDay() * 86400L + time.toSecondOfDay()
        - offset.getTotalSeconds();
  }

  static long epochSecond(Chronology chronology, Era era, int yearOfEra, int month, int day,
                          int hour, int minute, int second, ZoneOffset offset) {
    Objects.requireNonNull(era, "era");
    Objects.requireNonNull(offset, "zoneOffset");
    return chronology.epochSecond(chronology.prolepticYear(era, yearOfEra),
        month, day, hour, minute, second, offset);
  }

  static boolean isIsoBased(Chronology chronology) {
    return chronology instanceof IsoChronology || chronology instanceof JapaneseChronology
        || chronology instanceof MinguoChronology || chronology instanceof ThaiBuddhistChronology;
  }
}
