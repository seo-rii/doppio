package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface StackInstruction extends Instruction permits DoppioClassReader.StackValue {
  static StackInstruction of(Opcode opcode) { return DoppioClassReader.stack(opcode); }
}
