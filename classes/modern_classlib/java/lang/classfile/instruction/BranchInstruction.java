package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;

public sealed interface BranchInstruction extends Instruction permits DoppioClassReader.BranchValue {
  Label target();
  static BranchInstruction of(Opcode opcode, Label target) {
    return DoppioClassReader.branch(opcode, target);
  }
}
