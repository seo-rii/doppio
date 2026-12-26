package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface UnknownAttribute extends Attribute<UnknownAttribute>, ClassElement, MethodElement, FieldElement, CodeElement permits
    DoppioClassReader.RawAttribute {
  byte[] contents();
}
