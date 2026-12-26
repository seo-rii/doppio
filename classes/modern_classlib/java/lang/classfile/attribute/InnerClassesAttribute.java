package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAttributes;
import java.lang.classfile.*;
import java.util.Arrays;
import java.util.List;

public sealed interface InnerClassesAttribute extends Attribute<InnerClassesAttribute>, ClassElement permits
    DoppioAttributes.InnerClassesValue {
  List<InnerClassInfo> classes();
  static InnerClassesAttribute of(List<InnerClassInfo> classes) { return DoppioAttributes.innerClasses(classes); }
  static InnerClassesAttribute of(InnerClassInfo... classes) { return of(Arrays.asList(classes)); }
}
