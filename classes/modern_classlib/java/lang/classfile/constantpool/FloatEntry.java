package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.TypeKind;
public sealed interface FloatEntry extends AnnotationConstantValueEntry, ConstantValueEntry permits
    DoppioConstantPool.FloatValue {
  float floatValue();
  default TypeKind typeKind() { return TypeKind.FLOAT; }
}
