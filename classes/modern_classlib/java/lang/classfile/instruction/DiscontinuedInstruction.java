package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioDiscontinuedInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.Label;
import java.lang.classfile.Opcode;

/** Instructions whose use is restricted to the old class-file subroutine profile. */
public sealed interface DiscontinuedInstruction extends Instruction permits
    DiscontinuedInstruction.JsrInstruction, DiscontinuedInstruction.RetInstruction {
  sealed interface JsrInstruction extends DiscontinuedInstruction permits DoppioDiscontinuedInstructions.JsrValue {
    Label target();
    static JsrInstruction of(Opcode opcode, Label target) {
      return DoppioDiscontinuedInstructions.jsr(opcode, target);
    }
    static JsrInstruction of(Label target) { return of(Opcode.JSR, target); }
  }
  sealed interface RetInstruction extends DiscontinuedInstruction permits DoppioDiscontinuedInstructions.RetValue {
    int slot();
    static RetInstruction of(Opcode opcode, int slot) {
      return DoppioDiscontinuedInstructions.ret(opcode, slot);
    }
    static RetInstruction of(int slot) { return of(slot < 256 ? Opcode.RET : Opcode.RET_W, slot); }
  }
}
