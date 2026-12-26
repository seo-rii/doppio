package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface LoadInstruction extends Instruction permits DoppioClassReader.LoadValue {
  int slot();
  TypeKind typeKind();
  static LoadInstruction of(TypeKind kind, int slot) { return DoppioClassReader.load(kind, slot); }
  static LoadInstruction of(Opcode opcode, int slot) { return DoppioClassReader.load(opcode, slot); }
}
