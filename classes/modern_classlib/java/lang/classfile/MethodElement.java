package java.lang.classfile;

public sealed interface MethodElement extends ClassFileElement permits
    AccessFlags, CodeModel, CustomAttribute, java.lang.classfile.attribute.AnnotationDefaultAttribute,
    java.lang.classfile.attribute.DeprecatedAttribute, java.lang.classfile.attribute.ExceptionsAttribute,
    java.lang.classfile.attribute.MethodParametersAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleParameterAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleParameterAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.SignatureAttribute, java.lang.classfile.attribute.SyntheticAttribute,
    java.lang.classfile.attribute.UnknownAttribute {}
