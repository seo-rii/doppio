package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAnnotationAttributes;
import java.lang.classfile.Annotation;
import java.lang.classfile.Attribute;
import java.lang.classfile.MethodElement;
import java.util.List;

public sealed interface RuntimeVisibleParameterAnnotationsAttribute extends Attribute<RuntimeVisibleParameterAnnotationsAttribute>, MethodElement permits
    DoppioAnnotationAttributes.VisibleParametersValue {
  List<List<Annotation>> parameterAnnotations();
  static RuntimeVisibleParameterAnnotationsAttribute of(List<List<Annotation>> annotations) { return DoppioAnnotationAttributes.visibleParameterAnnotations(annotations); }
}
