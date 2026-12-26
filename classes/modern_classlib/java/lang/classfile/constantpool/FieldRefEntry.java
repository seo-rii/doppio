package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.ClassDesc;
public sealed interface FieldRefEntry extends MemberRefEntry permits DoppioConstantPool.FieldValue {
  default ClassDesc typeSymbol() { return ClassDesc.ofDescriptor(type().stringValue()); }
}
