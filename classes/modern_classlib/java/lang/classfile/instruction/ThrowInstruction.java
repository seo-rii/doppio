package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;

public sealed interface ThrowInstruction extends Instruction permits DoppioClassReader.ThrowValue {
  static ThrowInstruction of() { return DoppioClassReader.throwInstruction(); }
}
