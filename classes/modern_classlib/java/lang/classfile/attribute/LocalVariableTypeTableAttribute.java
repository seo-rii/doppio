package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
import java.lang.classfile.Attribute;
import java.util.List;

/** Encoded generic local-variable signatures; not a CodeElement. */
public sealed interface LocalVariableTypeTableAttribute extends Attribute<LocalVariableTypeTableAttribute> permits
    DoppioDebugAttributes.LocalTypesValue {
  List<LocalVariableTypeInfo> localVariableTypes();
  static LocalVariableTypeTableAttribute of(List<LocalVariableTypeInfo> locals) {
    return DoppioDebugAttributes.localVariableTypeTable(locals);
  }
}
