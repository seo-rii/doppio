package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import jdk.internal.doppio.classfile.DoppioDebugInstructions;
import java.lang.classfile.Label;
import java.lang.classfile.PseudoInstruction;
import java.lang.classfile.constantpool.Utf8Entry;
import java.lang.constant.ClassDesc;

public sealed interface LocalVariable extends PseudoInstruction permits DoppioDebugInstructions.LocalValue {
  int slot();
  Utf8Entry name();
  Utf8Entry type();
  Label startScope();
  Label endScope();
  default ClassDesc typeSymbol() { return ClassDesc.ofDescriptor(type().stringValue()); }
  static LocalVariable of(int slot, Utf8Entry name, Utf8Entry descriptor, Label start, Label end) {
    return DoppioDebugInstructions.localVariable(slot, name, descriptor, start, end);
  }
  static LocalVariable of(int slot, String name, ClassDesc descriptor, Label start, Label end) {
    return of(slot, DoppioConstantPool.temporaryPool().utf8Entry(name),
      DoppioConstantPool.temporaryPool().utf8Entry(descriptor), start, end);
  }
}
