package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.constantpool.ClassEntry;

public sealed interface NewMultiArrayInstruction extends Instruction permits
    DoppioMemoryInstructions.MultiArrayValue {
  ClassEntry arrayType();
  int dimensions();
  static NewMultiArrayInstruction of(ClassEntry arrayType, int dimensions) {
    return DoppioMemoryInstructions.newMultiArray(arrayType, dimensions);
  }
}
