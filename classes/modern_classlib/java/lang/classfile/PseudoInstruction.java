package java.lang.classfile;

public sealed interface PseudoInstruction extends CodeElement permits
    java.lang.classfile.instruction.CharacterRange, java.lang.classfile.instruction.ExceptionCatch,
    java.lang.classfile.instruction.LabelTarget, java.lang.classfile.instruction.LineNumber,
    java.lang.classfile.instruction.LocalVariable, java.lang.classfile.instruction.LocalVariableType {}
