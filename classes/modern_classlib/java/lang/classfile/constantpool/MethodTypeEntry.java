package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.ConstantDesc;
import java.lang.constant.MethodTypeDesc;
public sealed interface MethodTypeEntry extends LoadableConstantEntry permits DoppioConstantPool.MethodTypeValue {
  default ConstantDesc constantValue() { return asSymbol(); }
  Utf8Entry descriptor();
  MethodTypeDesc asSymbol();
  boolean matches(MethodTypeDesc descriptor);
}
