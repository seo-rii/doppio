package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAttributes;
import java.lang.classfile.*;

public sealed interface DeprecatedAttribute extends Attribute<DeprecatedAttribute>, ClassElement, MethodElement, FieldElement permits
    DoppioAttributes.DeprecatedValue {
  static DeprecatedAttribute of() { return DoppioAttributes.deprecatedAttribute(); }
}
