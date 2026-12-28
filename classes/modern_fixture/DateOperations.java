package classes.modern_test;

import java.time.*;
import java.time.chrono.*;
import java.time.temporal.ChronoUnit;
import java.time.temporal.UnsupportedTemporalTypeException;
import java.util.Arrays;
import java.util.stream.Stream;

public final class DateOperations {
  static void require(boolean value) { if (!value) throw new AssertionError(); }

  static void fails(Class<? extends RuntimeException> type, Runnable action) {
    try { action.run(); }
    catch (RuntimeException e) {
      if (e.getClass() == type) return;
      throw e;
    }
    throw new AssertionError(type);
  }

  static void dates() throws Exception {
    require(LocalDate.EPOCH.toEpochDay() == 0 && LocalDate.EPOCH.equals(LocalDate.of(1970, 1, 1)));
    require(LocalDate.MIN.getYear() == -999999999 && LocalDate.MAX.getYear() == 999999999);
    require(LocalDate.MIN.getEra() == IsoEra.BCE && LocalDate.MAX.getEra() == IsoEra.CE);
    require(LocalDate.of(0, 12, 31).getEra() == IsoEra.BCE);
    ChronoLocalDate date = LocalDate.EPOCH;
    require(date.getEra() == IsoEra.CE);
    require(LocalDate.class.getField("EPOCH").get(null) == LocalDate.EPOCH);
    System.out.println("date=epoch|min|max|era|covariance");
  }

  static void offsets() {
    long sum = 0;
    for (Instant instant : new Instant[]{Instant.EPOCH, Instant.ofEpochSecond(-1, 987654321),
        Instant.ofEpochSecond(-2208988801L), Instant.ofEpochSecond(1709164800L, 123)}) {
      for (ZoneOffset zone : new ZoneOffset[]{ZoneOffset.UTC, ZoneOffset.MIN, ZoneOffset.MAX,
          ZoneOffset.ofHoursMinutes(5, 45), ZoneOffset.ofTotalSeconds(-3153)}) {
        LocalDate date = LocalDate.ofInstant(instant, zone);
        LocalTime time = LocalTime.ofInstant(instant, zone);
        require(time.getNano() == instant.getNano());
        require(date.toEpochSecond(time, zone) == instant.getEpochSecond());
        require(time.toEpochSecond(date, zone) == instant.getEpochSecond());
        require(OffsetTime.of(time, zone).toEpochSecond(date) == instant.getEpochSecond());
        sum = 31 * sum + date.toEpochDay() + time.toNanoOfDay();
      }
    }
    require(Clock.tickMillis(ZoneOffset.UTC).getZone().equals(ZoneOffset.UTC));
    fails(NullPointerException.class, () -> LocalTime.ofInstant(Instant.EPOCH, null));
    fails(NullPointerException.class, () -> LocalDate.ofInstant(null, ZoneOffset.UTC));
    fails(DateTimeException.class, () -> LocalDate.ofInstant(Instant.MAX, ZoneOffset.UTC));
    System.out.println("offsets=" + sum);
  }

  static void ranges() {
    LocalDate leap = LocalDate.of(2024, 2, 28);
    require(leap.datesUntil(leap).count() == 0);
    require(leap.datesUntil(leap.plusDays(3)).count() == 3);
    System.out.println("leap=" + Arrays.toString(leap.datesUntil(leap.plusDays(3)).toArray()));
    LocalDate jan = LocalDate.of(2023, 1, 31), june = LocalDate.of(2023, 6, 1);
    System.out.println("month=" + Arrays.toString(jan.datesUntil(june, Period.ofMonths(1)).toArray()));
    System.out.println("backward=" + Arrays.toString(june.datesUntil(jan, Period.of(0, -1, -2)).toArray()));
    System.out.println("mixed=" + Arrays.toString(jan.datesUntil(june, Period.of(0, 1, 2)).toArray()));
    require(jan.datesUntil(june, Period.ofDays(3)).count() == 41);
    require(june.datesUntil(jan, Period.ofDays(-3)).count() == 41);
    require(LocalDate.MAX.minusDays(1).datesUntil(LocalDate.MAX, Period.ofMonths(2)).count() == 1);
    require(LocalDate.MIN.plusDays(1).datesUntil(LocalDate.MIN, Period.ofYears(-7)).count() == 1);
    try (Stream<LocalDate> longRange = LocalDate.MIN.datesUntil(LocalDate.MAX, Period.of(1, 2, 3))) {
      require(longRange.limit(4).count() == 4);
    }
    fails(IllegalArgumentException.class, () -> june.datesUntil(jan));
    fails(IllegalArgumentException.class, () -> jan.datesUntil(jan, Period.ZERO));
    fails(IllegalArgumentException.class, () -> jan.datesUntil(june, Period.ofDays(-1)));
    fails(IllegalArgumentException.class, () -> jan.datesUntil(june, Period.of(0, 1, -1)));
    fails(NullPointerException.class, () -> jan.datesUntil(null));
    System.out.println("steps=days|boundary|lazy|invalid");
  }

  static void duration() {
    long hash = 0;
    for (long millis : new long[]{-86400001, -86399999, -60001, -1, 0, 1, 60001, 86399999, 86400001}) {
      Duration value = Duration.ofMillis(millis);
      for (ChronoUnit unit : new ChronoUnit[]{ChronoUnit.NANOS, ChronoUnit.MILLIS, ChronoUnit.SECONDS,
          ChronoUnit.MINUTES, ChronoUnit.HOURS, ChronoUnit.HALF_DAYS, ChronoUnit.DAYS}) {
        hash = 31 * hash + value.truncatedTo(unit).toMillis();
      }
    }
    fails(UnsupportedTemporalTypeException.class, () -> Duration.ZERO.truncatedTo(ChronoUnit.WEEKS));
    fails(NullPointerException.class, () -> Duration.ZERO.truncatedTo(null));
    System.out.println("truncate=" + hash);
  }

  static void calendar() {
    Chronology iso = IsoChronology.INSTANCE;
    ZoneOffset west = ZoneOffset.ofHours(-9);
    require(iso.isIsoBased() && IsoChronology.INSTANCE.isIsoBased());
    require(JapaneseChronology.INSTANCE.isIsoBased());
    require(JapaneseEra.REIWA == JapaneseEra.of(3));
    require(JapaneseEra.REIWA == JapaneseEra.valueOf("Reiwa"));
    require(JapaneseDate.from(LocalDate.of(2019, 4, 30)).getEra() == JapaneseEra.HEISEI);
    require(JapaneseDate.from(LocalDate.of(2019, 5, 1)).getEra() == JapaneseEra.REIWA);
    require(JapaneseChronology.INSTANCE.epochSecond(JapaneseEra.REIWA, 1, 5, 1, 0, 0, 0, ZoneOffset.UTC) == 1556668800L);
    require(MinguoChronology.INSTANCE.isIsoBased());
    require(ThaiBuddhistChronology.INSTANCE.isIsoBased());
    require(!HijrahChronology.INSTANCE.isIsoBased());
    require(iso.epochSecond(1970, 1, 1, 0, 0, 0, ZoneOffset.UTC) == 0);
    require(iso.epochSecond(IsoEra.CE, 1970, 1, 1, 0, 0, 0, west) == 32400);
    require(MinguoChronology.INSTANCE.epochSecond(59, 1, 1, 0, 0, 0, ZoneOffset.UTC) == 0);
    require(ThaiBuddhistChronology.INSTANCE.epochSecond(ThaiBuddhistEra.BE, 2513, 1, 1, 0, 0, 0, west) == 32400);
    require(JapaneseChronology.INSTANCE.epochSecond(1989, 1, 8, 0, 0, 0, ZoneOffset.UTC) == 600220800L);
    for (LocalDate d : new LocalDate[]{LocalDate.MIN, LocalDate.of(0, 2, 29), LocalDate.MAX}) {
      require(IsoChronology.INSTANCE.epochSecond(d.getYear(), d.getMonthValue(), d.getDayOfMonth(), 23, 59, 59, west)
          == d.atTime(23, 59, 59).toEpochSecond(west));
    }
    fails(DateTimeException.class, () -> iso.epochSecond(2023, 2, 29, 0, 0, 0, west));
    fails(DateTimeException.class, () -> iso.epochSecond(1970, 1, 1, 24, 0, 0, west));
    fails(NullPointerException.class, () -> iso.epochSecond(1970, 1, 1, 0, 0, 0, null));
    fails(NullPointerException.class, () -> iso.epochSecond(null, 1970, 1, 1, 0, 0, 0, west));
    System.out.println("chronology=iso|eras|reiwa|leap|offsets|validation");
  }

  public static void main(String[] args) throws Exception {
    dates();
    offsets();
    ranges();
    duration();
    calendar();
  }
}
