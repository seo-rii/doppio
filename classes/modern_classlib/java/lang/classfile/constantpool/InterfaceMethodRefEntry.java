package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.MethodTypeDesc;
public sealed interface InterfaceMethodRefEntry extends MemberRefEntry permits
    DoppioConstantPool.InterfaceMethodValue {
  default MethodTypeDesc typeSymbol() { return MethodTypeDesc.ofDescriptor(type().stringValue()); }
}
