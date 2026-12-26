package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.TypeKind;
public sealed interface LongEntry extends AnnotationConstantValueEntry, ConstantValueEntry permits
    DoppioConstantPool.LongValue {
  long longValue();
  default TypeKind typeKind() { return TypeKind.LONG; }
}
