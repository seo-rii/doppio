package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;

public sealed interface ConvertInstruction extends Instruction permits DoppioClassReader.ConvertValue {
  TypeKind fromType();
  TypeKind toType();
  static ConvertInstruction of(TypeKind from, TypeKind to) { return DoppioClassReader.convert(from, to); }
  static ConvertInstruction of(Opcode opcode) { return DoppioClassReader.convert(opcode); }
}
