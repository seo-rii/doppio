package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.constantpool.ConstantPool;
import java.lang.classfile.constantpool.MethodHandleEntry;
import java.lang.classfile.constantpool.LoadableConstantEntry;
import java.util.List;
public sealed interface BootstrapMethodEntry permits DoppioConstantPool.Bootstrap {
  ConstantPool constantPool();
  int bsmIndex();
  MethodHandleEntry bootstrapMethod();
  List<LoadableConstantEntry> arguments();
}
