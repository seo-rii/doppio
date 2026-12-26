package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAnnotationAttributes;
import java.lang.classfile.Annotation;
import java.lang.classfile.Attribute;
import java.lang.classfile.MethodElement;
import java.util.List;

public sealed interface RuntimeInvisibleParameterAnnotationsAttribute extends Attribute<RuntimeInvisibleParameterAnnotationsAttribute>, MethodElement permits
    DoppioAnnotationAttributes.InvisibleParametersValue {
  List<List<Annotation>> parameterAnnotations();
  static RuntimeInvisibleParameterAnnotationsAttribute of(List<List<Annotation>> annotations) { return DoppioAnnotationAttributes.invisibleParameterAnnotations(annotations); }
}
