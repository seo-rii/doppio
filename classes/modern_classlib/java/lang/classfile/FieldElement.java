package java.lang.classfile;

public sealed interface FieldElement extends ClassFileElement permits
    AccessFlags, CustomAttribute, java.lang.classfile.attribute.ConstantValueAttribute,
    java.lang.classfile.attribute.DeprecatedAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.SignatureAttribute, java.lang.classfile.attribute.SyntheticAttribute,
    java.lang.classfile.attribute.UnknownAttribute {}
