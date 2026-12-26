package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.BootstrapMethodEntry;

public sealed interface DynamicConstantPoolEntry extends PoolEntry permits
    ConstantDynamicEntry, DoppioConstantPool.DynamicValue, InvokeDynamicEntry {
  BootstrapMethodEntry bootstrap();
  int bootstrapMethodIndex();
  NameAndTypeEntry nameAndType();
  default Utf8Entry name() { return nameAndType().name(); }
  default Utf8Entry type() { return nameAndType().type(); }
}
