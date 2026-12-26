package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface NopInstruction extends Instruction permits DoppioClassReader.NopValue {
  static NopInstruction of() { return DoppioClassReader.nop(); }
}
