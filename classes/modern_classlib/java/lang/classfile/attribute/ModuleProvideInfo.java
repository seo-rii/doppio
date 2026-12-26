package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioModuleAttributes;
import java.lang.classfile.constantpool.ClassEntry;
import java.lang.constant.ClassDesc;
import java.util.Arrays;
import java.util.List;

public sealed interface ModuleProvideInfo permits DoppioModuleAttributes.ProvideValue {
  ClassEntry provides();
  List<ClassEntry> providesWith();
  static ModuleProvideInfo of(ClassEntry service, List<ClassEntry> implementations) { return DoppioModuleAttributes.provide(service, implementations); }
  static ModuleProvideInfo of(ClassEntry service, ClassEntry... implementations) { return of(service, Arrays.asList(implementations)); }
  static ModuleProvideInfo of(ClassDesc service, List<ClassDesc> implementations) { return DoppioModuleAttributes.provide(service, implementations); }
  static ModuleProvideInfo of(ClassDesc service, ClassDesc... implementations) { return of(service, Arrays.asList(implementations)); }
}
