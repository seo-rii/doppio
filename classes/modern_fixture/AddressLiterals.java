package classes.modern_test;

import java.net.*;

public final class AddressLiterals {
  interface Parse { InetAddress read(String text); }
  static String address(Parse parser, String text) {
    try { return parser.read(text).getHostAddress(); }
    catch (IllegalArgumentException expected) { return "-"; }
    catch (NullPointerException expected) { if (text != null) throw expected; return "null"; }
  }
  public static void main(String[] args) {
    for (String s : new String[]{null,"","example.invalid","127.1","0","1.2.65535","001.002.003.010",
      "08.09.10.11","0xff.017.4.2","10.0xff","0xffffffff","4294967295","4294967296","1.2.3.256",
      "1.2.3.4.5","[1.2.3.4]","1..2"," 127.0.0.1","::1","[::1]","[::1%0]","::ffff:127.0.0.1",
      "::127.0.0.1","::0000ff","[::ffff:127.0.0.1%1]","::abcd%42","2001:DB8:1::2:3","0:1:2:3:4:5:6:7","::","::0x12","1::2::3",
      "[fe80::1%3]","::%",":::1","12345:1::","::127.1","1:2:3:4:5:6:7:8:9"}) {
      System.out.println(s + "=" + address(InetAddress::ofLiteral,s) + "/" + address(Inet4Address::ofLiteral,s)
        + "/" + address(Inet4Address::ofPosixLiteral,s) + "/" + address(Inet6Address::ofLiteral,s));
    }
  }
}
