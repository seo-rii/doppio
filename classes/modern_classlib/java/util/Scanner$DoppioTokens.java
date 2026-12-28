package java.util;

import java.util.stream.Stream;
import java.util.stream.StreamSupport;

final class Scanner$DoppioTokens {
  private Scanner$DoppioTokens() {}

  public static Stream<String> stream(final Scanner scanner) {
    Iterator<String> iterator = new Iterator<String>() {
      private final DoppioScanPosition cursor = new DoppioScanPosition();

      public boolean hasNext() {
        cursor.verify(scanner);
        return scanner.hasNext();
      }

      public String next() {
        cursor.verify(scanner);
        String value = scanner.next();
        cursor.remember(scanner);
        return value;
      }
    };
    return StreamSupport.stream(
      Spliterators.spliteratorUnknownSize(iterator, Spliterator.ORDERED | Spliterator.NONNULL),
      false
    ).onClose(new Runnable() {
      public void run() {
        scanner.close();
      }
    });
  }
}
