package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
import java.lang.classfile.Attribute;
import java.util.List;

/** Encoded Code line-number table; traversal exposes LineNumber pseudos instead. */
public sealed interface LineNumberTableAttribute extends Attribute<LineNumberTableAttribute> permits
    DoppioDebugAttributes.LinesValue {
  List<LineNumberInfo> lineNumbers();
  static LineNumberTableAttribute of(List<LineNumberInfo> lines) {
    return DoppioDebugAttributes.lineNumberTable(lines);
  }
}
