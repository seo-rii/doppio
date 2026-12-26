package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.constantpool.ClassEntry;
import java.lang.classfile.constantpool.ConstantPool;
import java.util.List;
import java.util.Optional;

public sealed interface ClassModel extends CompoundElement<ClassElement>, AttributedElement permits
    DoppioClassReader.ClassValue {
  ConstantPool constantPool();
  AccessFlags flags();
  ClassEntry thisClass();
  int majorVersion();
  int minorVersion();
  List<FieldModel> fields();
  List<MethodModel> methods();
  Optional<ClassEntry> superclass();
  List<ClassEntry> interfaces();
  boolean isModuleInfo();
}
