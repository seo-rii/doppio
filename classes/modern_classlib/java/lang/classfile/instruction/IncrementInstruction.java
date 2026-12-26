package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;

public sealed interface IncrementInstruction extends Instruction permits DoppioClassReader.IncrementValue {
  int slot();
  int constant();
  static IncrementInstruction of(int slot, int constant) {
    return DoppioClassReader.increment(slot, constant);
  }
}
