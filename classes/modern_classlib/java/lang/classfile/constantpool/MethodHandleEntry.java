package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.ConstantDesc;
import java.lang.constant.DirectMethodHandleDesc;
public sealed interface MethodHandleEntry extends LoadableConstantEntry permits DoppioConstantPool.HandleValue {
  default ConstantDesc constantValue() { return asSymbol(); }
  int kind();
  MemberRefEntry reference();
  DirectMethodHandleDesc asSymbol();
}
