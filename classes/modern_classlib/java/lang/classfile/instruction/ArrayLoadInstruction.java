package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.Opcode;
import java.lang.classfile.TypeKind;

public sealed interface ArrayLoadInstruction extends Instruction permits DoppioMemoryInstructions.ArrayLoadValue {
  TypeKind typeKind();
  static ArrayLoadInstruction of(Opcode opcode) { return DoppioMemoryInstructions.arrayLoad(opcode); }
}
