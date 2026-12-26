package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioClassReader;
import jdk.internal.doppio.classfile.DoppioMemoryInstructions;
public sealed interface Instruction extends CodeElement permits
    DoppioClassReader.InstructionValue, java.lang.classfile.instruction.ArrayLoadInstruction,
    java.lang.classfile.instruction.ArrayStoreInstruction, java.lang.classfile.instruction.BranchInstruction,
    java.lang.classfile.instruction.ConstantInstruction, java.lang.classfile.instruction.ConvertInstruction,
    java.lang.classfile.instruction.DiscontinuedInstruction, DoppioMemoryInstructions.Value,
    java.lang.classfile.instruction.FieldInstruction, java.lang.classfile.instruction.IncrementInstruction,
    java.lang.classfile.instruction.InvokeDynamicInstruction, java.lang.classfile.instruction.InvokeInstruction,
    java.lang.classfile.instruction.LoadInstruction, java.lang.classfile.instruction.LookupSwitchInstruction,
    java.lang.classfile.instruction.MonitorInstruction, java.lang.classfile.instruction.NewMultiArrayInstruction,
    java.lang.classfile.instruction.NewObjectInstruction,
    java.lang.classfile.instruction.NewPrimitiveArrayInstruction,
    java.lang.classfile.instruction.NewReferenceArrayInstruction, java.lang.classfile.instruction.NopInstruction,
    java.lang.classfile.instruction.OperatorInstruction, java.lang.classfile.instruction.ReturnInstruction,
    java.lang.classfile.instruction.StackInstruction, java.lang.classfile.instruction.StoreInstruction,
    java.lang.classfile.instruction.TableSwitchInstruction, java.lang.classfile.instruction.ThrowInstruction,
    java.lang.classfile.instruction.TypeCheckInstruction {
  Opcode opcode();
  int sizeInBytes();
}
