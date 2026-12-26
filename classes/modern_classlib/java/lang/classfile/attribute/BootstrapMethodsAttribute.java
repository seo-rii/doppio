package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAttributes;
import java.lang.classfile.*;
import java.util.List;

/** Bootstrap records are generated from the constant pool, not arbitrary builder elements. */
public sealed interface BootstrapMethodsAttribute extends Attribute<BootstrapMethodsAttribute> permits
    DoppioAttributes.BootstrapValue {
  List<BootstrapMethodEntry> bootstrapMethods();
  int bootstrapMethodsSize();
}
