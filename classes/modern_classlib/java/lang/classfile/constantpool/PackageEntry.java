package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.PackageDesc;

/** The typed CONSTANT_Package_info pool entry. */
public sealed interface PackageEntry extends PoolEntry permits DoppioConstantPool.PackageValue {
  Utf8Entry name();
  PackageDesc asSymbol();
  boolean matches(PackageDesc descriptor);
}
