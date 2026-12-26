package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
import java.lang.classfile.constantpool.ClassEntry;

public sealed interface NewObjectInstruction extends Instruction permits DoppioClassReader.NewObjectValue {
  ClassEntry className();
  static NewObjectInstruction of(ClassEntry className) { return DoppioClassReader.newObject(className); }
}
