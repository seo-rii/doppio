package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.ModuleDesc;

/** The typed CONSTANT_Module_info pool entry. */
public sealed interface ModuleEntry extends PoolEntry permits DoppioConstantPool.ModuleValue {
  Utf8Entry name();
  ModuleDesc asSymbol();
  boolean matches(ModuleDesc descriptor);
}
