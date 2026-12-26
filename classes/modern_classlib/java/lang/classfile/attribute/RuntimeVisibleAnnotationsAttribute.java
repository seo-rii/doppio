package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAnnotationAttributes;
import java.lang.classfile.Annotation;
import java.lang.classfile.Attribute;
import java.lang.classfile.ClassElement;
import java.lang.classfile.FieldElement;
import java.lang.classfile.MethodElement;
import java.util.Arrays;
import java.util.List;

public sealed interface RuntimeVisibleAnnotationsAttribute extends Attribute<RuntimeVisibleAnnotationsAttribute>, ClassElement, MethodElement, FieldElement permits
    DoppioAnnotationAttributes.VisibleValue {
  List<Annotation> annotations();
  static RuntimeVisibleAnnotationsAttribute of(List<Annotation> annotations) { return DoppioAnnotationAttributes.visibleAnnotations(annotations); }
  static RuntimeVisibleAnnotationsAttribute of(Annotation... annotations) { return of(Arrays.asList(annotations)); }
}
