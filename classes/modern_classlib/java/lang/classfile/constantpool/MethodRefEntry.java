package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.MethodTypeDesc;
public sealed interface MethodRefEntry extends MemberRefEntry permits DoppioConstantPool.MethodValue {
  default MethodTypeDesc typeSymbol() { return MethodTypeDesc.ofDescriptor(type().stringValue()); }
}
