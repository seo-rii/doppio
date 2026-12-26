package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.ClassDesc;
import java.lang.constant.ConstantDesc;
public sealed interface ClassEntry extends LoadableConstantEntry permits DoppioConstantPool.ClassValue {
  default ConstantDesc constantValue() { return asSymbol(); }
  Utf8Entry name();
  String asInternalName();
  ClassDesc asSymbol();
  boolean matches(ClassDesc descriptor);
}
