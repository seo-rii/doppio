package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.TypeKind;
public sealed interface IntegerEntry extends AnnotationConstantValueEntry, ConstantValueEntry permits
    DoppioConstantPool.IntValue {
  int intValue();
  default TypeKind typeKind() { return TypeKind.INT; }
}
