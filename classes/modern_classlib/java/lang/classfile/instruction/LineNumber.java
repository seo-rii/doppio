package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioDebugInstructions;
import java.lang.classfile.*;
public sealed interface LineNumber extends PseudoInstruction permits DoppioDebugInstructions.LineValue {
  int line();
  static LineNumber of(int line) { return DoppioDebugInstructions.lineNumber(line); }
}
