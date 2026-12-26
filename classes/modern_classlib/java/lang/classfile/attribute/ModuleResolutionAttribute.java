package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioModuleAttributes;
import java.lang.classfile.Attribute;
import java.lang.classfile.ClassElement;

public sealed interface ModuleResolutionAttribute extends Attribute<ModuleResolutionAttribute>, ClassElement permits
    DoppioModuleAttributes.ResolutionValue {
  int resolutionFlags();
  static ModuleResolutionAttribute of(int flags) { return DoppioModuleAttributes.resolution(flags); }
}
