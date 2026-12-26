package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface ReturnInstruction extends Instruction permits DoppioClassReader.ReturnValue {
  TypeKind typeKind();
  static ReturnInstruction of(TypeKind kind) { return DoppioClassReader.returnInstruction(kind); }
  static ReturnInstruction of(Opcode opcode) { return DoppioClassReader.returnInstruction(opcode); }
}
