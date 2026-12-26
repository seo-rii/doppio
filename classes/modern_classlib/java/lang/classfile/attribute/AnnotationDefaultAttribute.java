package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAnnotationAttributes;
import java.lang.classfile.AnnotationValue;
import java.lang.classfile.Attribute;
import java.lang.classfile.MethodElement;

public sealed interface AnnotationDefaultAttribute extends Attribute<AnnotationDefaultAttribute>, MethodElement permits
    DoppioAnnotationAttributes.DefaultValue {
  AnnotationValue defaultValue();
  static AnnotationDefaultAttribute of(AnnotationValue value) { return DoppioAnnotationAttributes.annotationDefault(value); }
}
