package java.lang.classfile;

public sealed interface ClassFileElement permits
    Attribute, AttributedElement, ClassElement, CodeElement, CompoundElement, FieldElement, MethodElement {}
