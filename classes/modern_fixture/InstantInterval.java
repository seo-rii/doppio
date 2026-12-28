package classes.modern_test;

import java.time.Duration;
import java.time.Instant;

public final class InstantInterval {
  public static void main(String[] args) {
    Instant start = Instant.ofEpochSecond(-1, 999999999);
    Instant end = Instant.ofEpochSecond(1, 1);
    if (!start.until(end).equals(Duration.ofSeconds(1, 2))) throw new AssertionError();
    if (!end.until(start).equals(Duration.ofSeconds(-1, -2))) throw new AssertionError();
    if (!start.until(start).isZero()) throw new AssertionError();
    if (!Instant.MIN.until(Instant.MAX).equals(Duration.between(Instant.MIN, Instant.MAX)))
      throw new AssertionError();
    try { end.until(null); throw new AssertionError(); }
    catch (NullPointerException expected) {}
    System.out.println("instant=borrow|carry|zero|bounds|null");
  }
}
