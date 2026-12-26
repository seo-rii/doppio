package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface OperatorInstruction extends Instruction permits DoppioClassReader.OperatorValue {
  TypeKind typeKind();
  static OperatorInstruction of(Opcode opcode) { return DoppioClassReader.operator(opcode); }
}
