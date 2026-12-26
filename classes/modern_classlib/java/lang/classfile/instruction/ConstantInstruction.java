package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioConstantInstructions;
import java.lang.classfile.Instruction;
import java.lang.classfile.Opcode;
import java.lang.classfile.TypeKind;
import java.lang.classfile.constantpool.LoadableConstantEntry;
import java.lang.constant.ConstantDesc;

/** Typed intrinsic, immediate, and constant-pool load instructions. */
public sealed interface ConstantInstruction extends Instruction permits
    ConstantInstruction.ArgumentConstantInstruction, ConstantInstruction.IntrinsicConstantInstruction,
    ConstantInstruction.LoadConstantInstruction, DoppioConstantInstructions.Value {
  ConstantDesc constantValue();
  TypeKind typeKind();
  sealed interface IntrinsicConstantInstruction extends ConstantInstruction permits
      DoppioConstantInstructions.IntrinsicValue {
    default TypeKind typeKind() { return DoppioConstantInstructions.intrinsicKind(opcode()); }
  }
  sealed interface ArgumentConstantInstruction extends ConstantInstruction permits
      DoppioConstantInstructions.ArgumentValue {
    Integer constantValue();
    default TypeKind typeKind() { return TypeKind.INT; }
  }
  sealed interface LoadConstantInstruction extends ConstantInstruction permits DoppioConstantInstructions.LoadValue {
    LoadableConstantEntry constantEntry();
    default TypeKind typeKind() { return constantEntry().typeKind(); }
  }
  static IntrinsicConstantInstruction ofIntrinsic(Opcode opcode) {
    return DoppioConstantInstructions.intrinsic(opcode);
  }
  static ArgumentConstantInstruction ofArgument(Opcode opcode, int value) {
    return DoppioConstantInstructions.argument(opcode, value);
  }
  static LoadConstantInstruction ofLoad(Opcode opcode, LoadableConstantEntry constant) {
    return DoppioConstantInstructions.load(opcode, constant);
  }
}
