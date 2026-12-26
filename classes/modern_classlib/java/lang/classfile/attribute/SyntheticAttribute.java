package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAttributes;
import java.lang.classfile.*;

public sealed interface SyntheticAttribute extends Attribute<SyntheticAttribute>, ClassElement, MethodElement, FieldElement permits
    DoppioAttributes.SyntheticValue {
  static SyntheticAttribute of() { return DoppioAttributes.synthetic(); }
}
