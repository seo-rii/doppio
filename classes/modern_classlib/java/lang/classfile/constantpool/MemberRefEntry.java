package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
public sealed interface MemberRefEntry extends PoolEntry permits
    DoppioConstantPool.Member, FieldRefEntry, InterfaceMethodRefEntry, MethodRefEntry {
  ClassEntry owner();
  NameAndTypeEntry nameAndType();
  default Utf8Entry name() { return nameAndType().name(); }
  default Utf8Entry type() { return nameAndType().type(); }
}
