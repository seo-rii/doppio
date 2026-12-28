package java.time;

import java.time.chrono.IsoEra;
import java.time.temporal.TemporalUnit;
import java.time.temporal.UnsupportedTemporalTypeException;
import java.util.Objects;
import java.util.stream.LongStream;
import java.util.stream.Stream;

/** Date and instant operations backed by the retained calendar and zone rules. */
final class DoppioDates {
  private DoppioDates() {}

  static Clock tickMillis(ZoneId zone) {
    return Clock.tick(Clock.system(zone), Duration.ofMillis(1));
  }

  static Duration until(Instant start, Instant end) {
    return Duration.between(start, end);
  }

  static Duration truncatedTo(Duration value, TemporalUnit unit) {
    Duration size = unit.getDuration();
    if (size.getSeconds() > 86400) throw new UnsupportedTemporalTypeException("Unit is too large");
    long nanos = size.toNanos();
    if (86400000000000L % nanos != 0)
      throw new UnsupportedTemporalTypeException("Unit must divide into a standard day without remainder");
    long partial = (value.getSeconds() % 86400) * 1000000000L + value.getNano();
    return value.minusNanos(partial % nanos);
  }

  static LocalDate dateOfInstant(Instant instant, ZoneId zone) {
    return LocalDateTime.ofInstant(instant, zone).toLocalDate();
  }

  static LocalTime timeOfInstant(Instant instant, ZoneId zone) {
    return LocalDateTime.ofInstant(instant, zone).toLocalTime();
  }

  static IsoEra getEra(LocalDate date) {
    return date.getYear() >= 1 ? IsoEra.CE : IsoEra.BCE;
  }

  static long toEpochSecond(LocalDate date, LocalTime time, ZoneOffset offset) {
    return date.toEpochDay() * 86400L + time.toSecondOfDay() - offset.getTotalSeconds();
  }

  static long toEpochSecond(LocalTime time, LocalDate date, ZoneOffset offset) {
    return toEpochSecond(date, time, offset);
  }

  static long toEpochSecond(OffsetTime time, LocalDate date) {
    return toEpochSecond(date, time.toLocalTime(), time.getOffset());
  }

  static Stream<LocalDate> datesUntil(LocalDate start, LocalDate end) {
    long first = start.toEpochDay(), limit = end.toEpochDay();
    if (limit < first) throw new IllegalArgumentException(end + " < " + start);
    return LongStream.range(first, limit).mapToObj(LocalDate::ofEpochDay);
  }

  static Stream<LocalDate> datesUntil(LocalDate start, LocalDate end, Period step) {
    Objects.requireNonNull(end);
    long months = step.toTotalMonths(), days = step.getDays();
    if (months == 0 && days == 0) throw new IllegalArgumentException("step is zero");
    if ((months > 0 && days < 0) || (months < 0 && days > 0))
      throw new IllegalArgumentException("period months and days are of opposite sign");
    long first = start.toEpochDay(), limit = end.toEpochDay();
    if (first == limit) return Stream.empty();
    boolean ascending = limit > first;
    if (ascending != (months > 0 || days > 0))
      throw new IllegalArgumentException(end + (ascending ? " > " : " < ") + start);

    // Step n is relative to the original date. Repeated addition would drift
    // after a short month and could step past LocalDate.MAX or MIN.
    long count = days == 0 ? Long.MAX_VALUE : 1 + (Math.abs(limit - first) - 1) / Math.abs(days);
    if (months != 0) {
      long distance = (end.getYear() - (long)start.getYear()) * 12 + end.getMonthValue() - start.getMonthValue();
      long lo = 0, hi = Math.min(count, Math.abs(distance) / Math.abs(months) + 1);
      while (lo < hi) {
        long mid = (lo + hi) >>> 1;
        long day = start.plusMonths(months * mid).toEpochDay() + days * mid;
        if (ascending ? day < limit : day > limit) lo = mid + 1;
        else hi = mid;
      }
      count = lo;
    }
    return LongStream.range(0, count).mapToObj(i -> start.plusMonths(months * i).plusDays(days * i));
  }
}
