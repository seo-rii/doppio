package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
import java.lang.classfile.Attribute;
import java.util.List;

/** Raw character-range entries retain encoded inclusive end_pc values. */
public sealed interface CharacterRangeTableAttribute extends Attribute<CharacterRangeTableAttribute> permits
    DoppioDebugAttributes.RangesValue {
  List<CharacterRangeInfo> characterRangeTable();
  static CharacterRangeTableAttribute of(List<CharacterRangeInfo> ranges) {
    return DoppioDebugAttributes.characterRangeTable(ranges);
  }
}
