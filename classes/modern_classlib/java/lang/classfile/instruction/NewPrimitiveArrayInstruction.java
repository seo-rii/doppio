package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.TypeKind;

public sealed interface NewPrimitiveArrayInstruction extends Instruction permits
    DoppioMemoryInstructions.PrimitiveArrayValue {
  TypeKind typeKind();
  static NewPrimitiveArrayInstruction of(TypeKind typeKind) { return DoppioMemoryInstructions.newPrimitiveArray(typeKind); }
}
