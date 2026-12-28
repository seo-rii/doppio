package java.net;

import java.util.Enumeration;

/** Parse literals as bytes, without falling through to a name service. */
final class DoppioLiterals {
  private static IllegalArgumentException invalid(String s) {
    return new IllegalArgumentException("Invalid address literal: " + s);
  }

  private static long number(String value, int start, int radix, long limit) {
    if (start == value.length()) throw invalid(value);
    long n = 0;
    for (int i = start; i < value.length(); i++) {
      char c = value.charAt(i);
      int digit = c < 128 ? Character.digit(c, radix) : -1;
      if (digit < 0 || (n = n * radix + digit) > limit) throw invalid(value);
    }
    return n;
  }

  // With fewer than four components the final number fills the remaining bytes.
  private static byte[] v4(String text, boolean posix, boolean quad) {
    if (text.isEmpty() || (!posix && text.length() > 15)) throw invalid(text);
    String[] fields = text.split("\\.", -1);
    if (fields.length > 4 || (quad && fields.length != 4)) throw invalid(text);
    byte[] result = new byte[4];
    for (int i = 0; i < fields.length; i++) {
      String field = fields[i];
      boolean alt = posix && field.startsWith("0");
      boolean hex = alt && (field.startsWith("0x") || field.startsWith("0X"));
      int bytes = i + 1 == fields.length ? 4 - i : 1;
      long n = number(field, hex ? 2 : 0, hex ? 16 : alt ? 8 : 10, (1L << (8 * bytes)) - 1);
      while (bytes > 0) {
        result[i + --bytes] = (byte)n;
        n >>>= 8;
      }
    }
    return result;
  }

  static InetAddress ofLiteral(String text) {
    return text.indexOf(':') < 0 ? ipv4(text) : ipv6(text);
  }

  static Inet4Address ipv4(String text) {
    return address4(text, false);
  }

  static Inet4Address ofPosixLiteral(String text) {
    return address4(text, true);
  }

  private static Inet4Address address4(String text, boolean posix) {
    try {
      return (Inet4Address)InetAddress.getByAddress(v4(text, posix, false));
    } catch (UnknownHostException impossible) {
      throw new AssertionError(impossible);
    }
  }

  private static int groups(String fragment, byte[] buffer, int cursor, boolean last) {
    if (fragment.isEmpty()) return cursor;
    String[] parts = fragment.split(":", -1);
    for (int i = 0; i < parts.length; i++) {
      String part = parts[i];
      if (last && i+1 == parts.length && part.indexOf('.') >= 0) {
        if (cursor > 12) throw invalid(fragment);
        System.arraycopy(v4(part,false,true), 0, buffer, cursor, 4);
        cursor += 4;
      } else {
        // A group may contain extra leading zeroes. Bound its value to 16 bits.
        if (cursor > 14) throw invalid(fragment);
        int n = (int)number(part, 0, 16, 65535);
        buffer[cursor++] = (byte)(n >>> 8);
        buffer[cursor++] = (byte)n;
      }
    }
    return cursor;
  }

  static InetAddress ipv6(String text) {
    String body = text;
    if (text.startsWith("[") && text.endsWith("]")) body = text.substring(1,text.length()-1);
    int percent = body.indexOf('%');
    String scope = null;
    if (percent >= 0) {
      scope = body.substring(percent+1);
      body = body.substring(0,percent);
      if (scope.isEmpty()) throw invalid(text);
    }
    int gap = body.indexOf("::");
    byte[] bytes = new byte[16];
    if (gap < 0) {
      if (groups(body,bytes,0,true) != 16) throw invalid(text);
    } else {
      int head = groups(body.substring(0,gap),bytes,0,false);
      byte[] tail = new byte[16];
      int end = groups(body.substring(gap+2),tail,0,true);
      if (head + end >= 16) throw invalid(text);
      System.arraycopy(tail,0,bytes,16-end,end);
    }
    try {
      // Includes conversion of IPv4-mapped addresses to Inet4Address.
      InetAddress address = InetAddress.getByAddress(bytes);
      if (scope == null) return address;
      if (address instanceof Inet4Address) throw invalid(text);
      if (scope.charAt(0) >= '0' && scope.charAt(0) <= '9') {
        return Inet6Address.getByAddress(null,bytes,(int)number(scope,0,10,Integer.MAX_VALUE));
      }
      Enumeration<NetworkInterface> devices = NetworkInterface.getNetworkInterfaces();
      while (devices.hasMoreElements()) {
        NetworkInterface device = devices.nextElement();
        if (scope.equals(device.getName())) return Inet6Address.getByAddress(null,bytes,device);
      }
      throw invalid(text);
    } catch (SocketException | UnknownHostException e) {
      throw invalid(text);
    }
  }
}
