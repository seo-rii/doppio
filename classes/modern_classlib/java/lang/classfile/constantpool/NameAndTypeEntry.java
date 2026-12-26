package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
public sealed interface NameAndTypeEntry extends PoolEntry permits
    DoppioConstantPool.NameType { Utf8Entry name(); Utf8Entry type(); }
