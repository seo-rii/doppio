package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
public sealed interface CharacterRangeInfo permits DoppioDebugAttributes.RangeInfo {
  int startPc();
  int endPc();
  int characterRangeStart();
  int characterRangeEnd();
  int flags();
  static CharacterRangeInfo of(int startPc, int endPc, int rangeStart, int rangeEnd, int flags) {
    return DoppioDebugAttributes.characterRangeInfo(startPc, endPc, rangeStart, rangeEnd, flags);
  }
}
