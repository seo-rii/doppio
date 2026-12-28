package classes.modern_test;

import java.util.*;
import java.util.stream.Collectors;

public class UtilDiscovery {
  public static void main(String... args) {
    boolean currencies = Currency.availableCurrencies().collect(Collectors.toSet()).equals(Currency.getAvailableCurrencies());
    boolean zones = Arrays.equals(TimeZone.availableIDs().toArray(String[]::new), TimeZone.getAvailableIDs());
    System.out.println("inventory=" + currencies + "/" + zones + "/"
        + Arrays.equals(TimeZone.availableIDs(0).toArray(String[]::new), TimeZone.getAvailableIDs(0)) + "/"
        + TimeZone.availableIDs(Integer.MAX_VALUE).count());
  }
}
