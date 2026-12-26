package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
import java.lang.classfile.Attribute;
import java.util.List;

/** Encoded Code local-variable table; not a CodeElement. */
public sealed interface LocalVariableTableAttribute extends Attribute<LocalVariableTableAttribute> permits
    DoppioDebugAttributes.LocalsValue {
  List<LocalVariableInfo> localVariables();
  static LocalVariableTableAttribute of(List<LocalVariableInfo> locals) {
    return DoppioDebugAttributes.localVariableTable(locals);
  }
}
