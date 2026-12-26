package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.Opcode;

public sealed interface MonitorInstruction extends Instruction permits DoppioMemoryInstructions.MonitorValue {
  static MonitorInstruction of(Opcode opcode) { return DoppioMemoryInstructions.monitor(opcode); }
}
