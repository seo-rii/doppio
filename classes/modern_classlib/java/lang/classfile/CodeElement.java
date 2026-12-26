package java.lang.classfile;

public sealed interface CodeElement extends ClassFileElement permits
    CustomAttribute, Instruction, PseudoInstruction,
    java.lang.classfile.attribute.RuntimeInvisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.StackMapTableAttribute, java.lang.classfile.attribute.UnknownAttribute {}
