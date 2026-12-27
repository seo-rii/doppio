package java.lang;

final class DoppioCharacter {
  private DoppioCharacter() {
  }

  static String toString(int codePoint) {
    if (!Character.isValidCodePoint(codePoint)) {
      throw new IllegalArgumentException("Not a valid Unicode code point: 0x" +
          Integer.toHexString(codePoint).toUpperCase());
    }
    return new String(Character.toChars(codePoint));
  }

  static native boolean isEmoji(int cp);
  static native boolean isEmojiPresentation(int cp);
  static native boolean isEmojiModifier(int cp);
  static native boolean isEmojiModifierBase(int cp);
  static native boolean isEmojiComponent(int cp);
  static native boolean isExtendedPictographic(int cp);
  private static native int lookupName(String normalized);

  static int codePointOf(String name) {
    int cp = lookupName(name.trim().toUpperCase(java.util.Locale.ROOT));
    if (cp < 0) throw new IllegalArgumentException("Unrecognized character name :" + name);
    return cp;
  }
}
