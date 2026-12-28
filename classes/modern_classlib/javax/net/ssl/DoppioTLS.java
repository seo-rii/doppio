package javax.net.ssl;

import java.util.HashSet;

/** Provider-independent values. No TLS provider or connection is selected here. */
final class DoppioTLS {
  static int packetSize(int value) {
    if (value < 0) throw new IllegalArgumentException("The maximum packet size cannot be negative");
    return value;
  }

  static String[] copy(String[] values) {
    return values == null ? null : values.clone();
  }

  static String[] checked(String[] values, String property) {
    boolean alpn = property.equals("ApplicationProtocols");
    if (values == null) {
      if (alpn) throw new IllegalArgumentException("protocols was null");
      return null;
    }
    String[] copy = values.clone();
    HashSet<String> used = property.equals("NamedGroups") ? new HashSet<>() : null;
    for (String value : copy) {
      if (value == null || value.isEmpty() || (!alpn && value.codePoints().allMatch(Character::isWhitespace))) {
        throw new IllegalArgumentException("Invalid " + property + " element");
      }
      if (used != null && !used.add(value)) throw new IllegalArgumentException("Duplicate named group " + value);
    }
    return copy;
  }

  static String describe(String result, long sequenceNumber) {
    if (sequenceNumber == -1) return result;
    return result + " sequenceNumber = " + Long.toUnsignedString(sequenceNumber);
  }
}
