package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.Opcode;
import java.lang.classfile.TypeKind;

public sealed interface ArrayStoreInstruction extends Instruction permits DoppioMemoryInstructions.ArrayStoreValue {
  TypeKind typeKind();
  static ArrayStoreInstruction of(Opcode opcode) { return DoppioMemoryInstructions.arrayStore(opcode); }
}
