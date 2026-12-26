package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.TypeKind;
public sealed interface DoubleEntry extends AnnotationConstantValueEntry, ConstantValueEntry permits
    DoppioConstantPool.DoubleValue {
  double doubleValue();
  default TypeKind typeKind() { return TypeKind.DOUBLE; }
}
