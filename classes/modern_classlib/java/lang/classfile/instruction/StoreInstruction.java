package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface StoreInstruction extends Instruction permits DoppioClassReader.StoreValue {
  int slot();
  TypeKind typeKind();
  static StoreInstruction of(TypeKind kind, int slot) { return DoppioClassReader.store(kind, slot); }
  static StoreInstruction of(Opcode opcode, int slot) { return DoppioClassReader.store(opcode, slot); }
}
