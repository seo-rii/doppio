package classes.modern_test;

import java.lang.Character.UnicodeBlock;
import java.lang.Character.UnicodeScript;
import java.lang.reflect.Modifier;
import java.util.Locale;

public final class UnicodeSubsets {
  private static void check(boolean valid, String message) {
    if (!valid) throw new AssertionError(message);
  }

  private static void reject(Class<? extends RuntimeException> type, Runnable test) {
    try {
      test.run();
      throw new AssertionError(type);
    } catch (RuntimeException error) {
      if (error.getClass() != type) throw error;
    }
  }

  private static void constants() throws Exception {
    int blocks = 0, signature = 0;
    for (var field : UnicodeBlock.class.getDeclaredFields()) {
      if (!Modifier.isPublic(field.getModifiers())) continue;
      check(field.getModifiers() == (Modifier.PUBLIC | Modifier.STATIC | Modifier.FINAL), "block flags");
      var value = (UnicodeBlock) field.get(null);
      check(value == UnicodeBlock.forName(field.getName()) && field.getName().equals(value.toString()), field.getName());
      blocks++;
      signature += field.getName().hashCode();
    }
    UnicodeScript[] scripts = UnicodeScript.values();
    int order = 1;
    for (int n = 0; n < scripts.length; n++) {
      var value = scripts[n];
      check(value.ordinal() == n && UnicodeScript.valueOf(value.name()) == value, "enum");
      check(UnicodeScript.forName(value.name().toLowerCase(Locale.ROOT)) == value, value.name());
      var field = UnicodeScript.class.getField(value.name());
      check(field.isEnumConstant() && field.get(null) == value, "script field");
      order = order * 31 + value.name().hashCode();
    }
    check(UnicodeScript.class.getEnumConstants().length == scripts.length, "enum constants");
    check(UnicodeScript.class.getDeclaringClass() == Character.class &&
        UnicodeBlock.class.getDeclaringClass() == Character.class, "nesting");
    System.out.println("FIELDS|blocks=" + blocks + "|names=" + signature + "|scripts=" + scripts.length + "|order=" + order);
  }

  private static void aliases() {
    check(UnicodeBlock.forName("Cyrillic Supplement") == UnicodeBlock.CYRILLIC_SUPPLEMENTARY, "renamed");
    check(UnicodeBlock.forName("CyrillicExtended-D") == UnicodeBlock.CYRILLIC_EXTENDED_D, "hyphen");
    check(UnicodeBlock.forName("nag mundari") == UnicodeBlock.NAG_MUNDARI, "spaces");
    check(UnicodeBlock.forName("CJK UNIFIED IDEOGRAPHS EXTENSION H") == UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS_EXTENSION_H, "CJK");
    check(UnicodeScript.forName("NaGm") == UnicodeScript.NAG_MUNDARI, "alias");
    check(UnicodeScript.forName("Zyyy") == UnicodeScript.COMMON && UnicodeScript.forName("Zzzz") == UnicodeScript.UNKNOWN,
        "ISO codes");
    reject(IllegalArgumentException.class, () -> UnicodeBlock.forName(" Basic Latin"));
    reject(IllegalArgumentException.class, () -> UnicodeScript.forName("Nag Mundari"));
    reject(NullPointerException.class, () -> UnicodeBlock.forName(null));
    reject(NullPointerException.class, () -> UnicodeScript.forName(null));
    System.out.println("ALIASES|blocks=4|scripts=3|rejected=4");
  }

  private static void ranges() {
    check(UnicodeBlock.of('0') == UnicodeBlock.BASIC_LATIN && UnicodeBlock.of(0xd800) == UnicodeBlock.HIGH_SURROGATES,
        "BMP");
    check(UnicodeBlock.of(0x11f00) == UnicodeBlock.KAWI && UnicodeBlock.of(0x11f5f) == UnicodeBlock.KAWI,
        "Kawi block");
    check(UnicodeScript.of(0x11f02) == UnicodeScript.KAWI && UnicodeScript.of(0x11f5f) == UnicodeScript.UNKNOWN,
        "unassigned script");
    check(UnicodeScript.of(0x1e4d0) == UnicodeScript.NAG_MUNDARI && UnicodeBlock.of(0x1e4ff) == UnicodeBlock.NAG_MUNDARI,
        "supplementary");
    check(UnicodeBlock.of(0x10ffff) == UnicodeBlock.SUPPLEMENTARY_PRIVATE_USE_AREA_B &&
        UnicodeScript.of(0x10ffff) == UnicodeScript.UNKNOWN, "upper bound");
    reject(IllegalArgumentException.class, () -> UnicodeBlock.of(-1));
    reject(IllegalArgumentException.class, () -> UnicodeBlock.of(0x110000));
    reject(IllegalArgumentException.class, () -> UnicodeScript.of(-1));
    reject(IllegalArgumentException.class, () -> UnicodeScript.of(0x110000));
    System.out.println("LOOKUP|bmp=true|supplementary=true|unassigned=true|rejected=4");
  }

  private static void profile() throws Exception {
    int point = 0x105c0;
    var block = UnicodeBlock.of(point);
    var script = UnicodeScript.of(point);
    if (block == null) {
      check(script == UnicodeScript.UNKNOWN, "absent script");
      for (var type : new Class<?>[]{UnicodeBlock.class, UnicodeScript.class}) {
        try {
          type.getField("TODHRI");
          throw new AssertionError("leaked field");
        } catch (NoSuchFieldException expected) {}
      }
      reject(IllegalArgumentException.class, () -> UnicodeBlock.forName("Todhri"));
      reject(IllegalArgumentException.class, () -> UnicodeScript.forName("Todr"));
    } else {
      check(UnicodeBlock.class.getField("TODHRI").get(null) == block && UnicodeBlock.forName("Todhri") == block, "new block");
      check(UnicodeScript.class.getField("TODHRI").get(null) == script && UnicodeScript.forName("Todr") == script, "new script");
    }
    System.out.println("PROFILE|block=" + block + "|script=" + script + "|extension=" + UnicodeBlock.of(0x2ebf0));
  }

  public static void main(String[] args) throws Exception {
    constants();
    aliases();
    ranges();
    profile();
  }
}
