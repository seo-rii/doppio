package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioMetadataAttributes;
import java.lang.classfile.Attribute;
import java.lang.classfile.ClassElement;
import java.util.Arrays;
import java.util.List;

public sealed interface RecordAttribute extends Attribute<RecordAttribute>, ClassElement permits
    DoppioMetadataAttributes.RecordValue {
  List<RecordComponentInfo> components();
  static RecordAttribute of(List<RecordComponentInfo> components) { return DoppioMetadataAttributes.record(components); }
  static RecordAttribute of(RecordComponentInfo... components) { return of(Arrays.asList(components)); }
}
