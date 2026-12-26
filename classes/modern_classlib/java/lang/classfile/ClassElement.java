package java.lang.classfile;

public sealed interface ClassElement extends ClassFileElement permits
    AccessFlags, ClassFileVersion, CustomAttribute, FieldModel, Interfaces, MethodModel, Superclass,
    java.lang.classfile.attribute.CompilationIDAttribute, java.lang.classfile.attribute.DeprecatedAttribute,
    java.lang.classfile.attribute.EnclosingMethodAttribute, java.lang.classfile.attribute.InnerClassesAttribute,
    java.lang.classfile.attribute.ModuleAttribute, java.lang.classfile.attribute.ModuleHashesAttribute,
    java.lang.classfile.attribute.ModuleMainClassAttribute, java.lang.classfile.attribute.ModulePackagesAttribute,
    java.lang.classfile.attribute.ModuleResolutionAttribute, java.lang.classfile.attribute.ModuleTargetAttribute,
    java.lang.classfile.attribute.NestHostAttribute, java.lang.classfile.attribute.NestMembersAttribute,
    java.lang.classfile.attribute.PermittedSubclassesAttribute, java.lang.classfile.attribute.RecordAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeInvisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleAnnotationsAttribute,
    java.lang.classfile.attribute.RuntimeVisibleTypeAnnotationsAttribute,
    java.lang.classfile.attribute.SignatureAttribute, java.lang.classfile.attribute.SourceDebugExtensionAttribute,
    java.lang.classfile.attribute.SourceFileAttribute, java.lang.classfile.attribute.SourceIDAttribute,
    java.lang.classfile.attribute.SyntheticAttribute, java.lang.classfile.attribute.UnknownAttribute {}
