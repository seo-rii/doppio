import java.io.BufferedOutputStream;
import java.io.DataOutputStream;
import java.util.Arrays;

/** Run on each pinned JDK. Collapse adjacent equal properties and mapping deltas. */
public final class UnicodeSnapshot {
  public static void main(String[] args) throws Exception {
    int[] previous = null;
    try (DataOutputStream out = new DataOutputStream(new BufferedOutputStream(System.out))) {
      for (int c=0; c<=Character.MAX_CODE_POINT + 1; c++) {
        int properties = Character.getType(c) | ((Character.getDirectionality(c)+1) << 5);
        if (Character.isLowerCase(c)) properties |= 1 << 10;
        if (Character.isUpperCase(c)) properties |= 1 << 11;
        if (Character.isTitleCase(c)) properties |= 1 << 12;
        if (Character.isDigit(c)) properties |= 1 << 13;
        if (Character.isDefined(c)) properties |= 1 << 14;
        if (Character.isLetter(c)) properties |= 1 << 15;
        if (Character.isLetterOrDigit(c)) properties |= 1 << 16;
        if (Character.isAlphabetic(c)) properties |= 1 << 17;
        if (Character.isIdeographic(c)) properties |= 1 << 18;
        if (Character.isJavaIdentifierStart(c)) properties |= 1 << 19;
        if (Character.isJavaIdentifierPart(c)) properties |= 1 << 20;
        if (Character.isUnicodeIdentifierStart(c)) properties |= 1 << 21;
        if (Character.isUnicodeIdentifierPart(c)) properties |= 1 << 22;
        if (Character.isIdentifierIgnorable(c)) properties |= 1 << 23;
        if (Character.isSpaceChar(c)) properties |= 1 << 24;
        if (Character.isWhitespace(c)) properties |= 1 << 25;
        if (Character.isMirrored(c)) properties |= 1 << 26;
        int pictographs = 0;
        if (Character.isEmoji(c)) pictographs |= 1;
        if (Character.isEmojiPresentation(c)) pictographs |= 2;
        if (Character.isEmojiModifier(c)) pictographs |= 4;
        if (Character.isEmojiModifierBase(c)) pictographs |= 8;
        if (Character.isEmojiComponent(c)) pictographs |= 16;
        if (Character.isExtendedPictographic(c)) pictographs |= 32;
        int[] current = {properties, Character.toLowerCase(c)-c, Character.toUpperCase(c)-c,
            Character.toTitleCase(c)-c, Character.getNumericValue(c), Character.digit(c,36), pictographs};
        if (c > Character.MAX_CODE_POINT || !Arrays.equals(current,previous)) {
          out.writeInt(c);
          for (int property : current) out.writeInt(property);
          previous = current;
        }
      }
    }
  }
}
