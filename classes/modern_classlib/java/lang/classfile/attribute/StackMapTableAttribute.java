package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
import java.util.List;

public sealed interface StackMapTableAttribute extends Attribute<StackMapTableAttribute>, CodeElement permits
    DoppioClassReader.StackMapValue {
  List<StackMapFrameInfo> entries();
  static StackMapTableAttribute of(List<StackMapFrameInfo> entries) {
    return DoppioClassReader.stackMapTable(entries);
  }
}
