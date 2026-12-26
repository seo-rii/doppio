package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
public sealed interface LineNumberInfo permits DoppioDebugAttributes.LineInfo {
  int startPc();
  int lineNumber();
  static LineNumberInfo of(int startPc, int lineNumber) {
    return DoppioDebugAttributes.lineNumberInfo(startPc, lineNumber);
  }
}
