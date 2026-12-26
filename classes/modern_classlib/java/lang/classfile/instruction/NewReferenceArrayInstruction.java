package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.constantpool.ClassEntry;

public sealed interface NewReferenceArrayInstruction extends Instruction permits
    DoppioMemoryInstructions.ReferenceArrayValue {
  ClassEntry componentType();
  static NewReferenceArrayInstruction of(ClassEntry componentType) { return DoppioMemoryInstructions.newReferenceArray(componentType); }
}
