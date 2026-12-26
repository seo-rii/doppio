package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioBuilders;
import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.constantpool.Utf8Entry;
import java.lang.constant.ClassDesc;
import java.util.Optional;

public sealed interface FieldModel extends CompoundElement<FieldElement>, AttributedElement, ClassElement permits
    DoppioBuilders.FieldValue, DoppioClassReader.FieldValue {
  AccessFlags flags();
  Optional<ClassModel> parent();
  Utf8Entry fieldName();
  Utf8Entry fieldType();
  default ClassDesc fieldTypeSymbol() { return ClassDesc.ofDescriptor(fieldType().stringValue()); }

}
