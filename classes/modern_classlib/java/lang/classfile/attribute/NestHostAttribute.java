package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAttributes;
import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.classfile.*;
import java.lang.classfile.constantpool.ClassEntry;
import java.lang.constant.ClassDesc;

public sealed interface NestHostAttribute extends Attribute<NestHostAttribute>, ClassElement permits
    DoppioAttributes.NestHostValue {
  ClassEntry nestHost();
  static NestHostAttribute of(ClassEntry host) { return DoppioAttributes.nestHost(host); }
  static NestHostAttribute of(ClassDesc host) { return of(new DoppioConstantPool().classEntry(host)); }
}
