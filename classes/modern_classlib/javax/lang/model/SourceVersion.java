package javax.lang.model;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Source release rules for the language model, independent of host JavaScript. */
public enum SourceVersion {
  RELEASE_0, RELEASE_1, RELEASE_2, RELEASE_3, RELEASE_4, RELEASE_5, RELEASE_6,
  RELEASE_7, RELEASE_8, RELEASE_9, RELEASE_10, RELEASE_11, RELEASE_12, RELEASE_13,
  RELEASE_14, RELEASE_15, RELEASE_16, RELEASE_17, RELEASE_18, RELEASE_19,
  RELEASE_20, RELEASE_21, RELEASE_22, RELEASE_23, RELEASE_24, RELEASE_25;

  private static final SourceVersion CURRENT =
      "21".equals(System.getProperty("doppio.java.release")) ? RELEASE_21 : RELEASE_25;

  private static final Set<String> RESERVED = new HashSet<>(Arrays.asList(
      "abstract", "boolean", "break", "byte", "case", "catch", "char", "class",
      "const", "continue", "default", "do", "double", "else", "extends", "false",
      "final", "finally", "float", "for", "goto", "if", "implements", "import",
      "instanceof", "int", "interface", "long", "native", "new", "null", "package",
      "private", "protected", "public", "return", "short", "static", "super",
      "switch", "synchronized", "this", "throw", "throws", "transient", "true",
      "try", "void", "volatile", "while"));

  public static SourceVersion latest() { return CURRENT; }
  public static SourceVersion latestSupported() { return CURRENT; }

  public static boolean isIdentifier(CharSequence text) {
    String s = text.toString();
    if (s.isEmpty()) return false;
    int cp = s.codePointAt(0);
    if (!Character.isJavaIdentifierStart(cp)) return false;
    for (int i = Character.charCount(cp); i < s.length(); i += Character.charCount(cp)) {
      cp = s.codePointAt(i);
      if (!Character.isJavaIdentifierPart(cp)) return false;
    }
    return true;
  }

  public static boolean isName(CharSequence name) { return isName(name, CURRENT); }

  public static boolean isName(CharSequence name, SourceVersion version) {
    String text = name.toString();
    int start = 0;
    while (true) {
      int end = text.indexOf('.', start);
      String id = end == -1 ? text.substring(start) : text.substring(start, end);
      if (!isIdentifier(id) || isKeyword(id, version)) return false;
      if (end == -1) return true;
      start = end + 1;
    }
  }

  public static boolean isKeyword(CharSequence token) { return isKeyword(token, CURRENT); }

  public static boolean isKeyword(CharSequence token, SourceVersion version) {
    String word = token.toString();
    switch (word) {
      case "strictfp": return version.compareTo(RELEASE_2) >= 0;
      case "assert": return version.compareTo(RELEASE_4) >= 0;
      case "enum": return version.compareTo(RELEASE_5) >= 0;
      case "_": return version.compareTo(RELEASE_9) >= 0;
      default: return RESERVED.contains(word);
    }
  }

  public static SourceVersion valueOf(Runtime$Version version) {
    int number = version.feature();
    if (number > CURRENT.ordinal()) throw new IllegalArgumentException("Unknown release " + number);
    return valueOf("RELEASE_" + number);
  }

  public Runtime$Version runtimeVersion() {
    return ordinal() < 6 ? null : Runtime$Version.parse(Integer.toString(ordinal()));
  }
}
