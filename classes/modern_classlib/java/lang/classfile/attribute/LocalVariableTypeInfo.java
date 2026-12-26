package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
import java.lang.classfile.constantpool.Utf8Entry;

public sealed interface LocalVariableTypeInfo permits DoppioDebugAttributes.LocalTypeInfo {
  int startPc();
  int length();
  Utf8Entry name();
  Utf8Entry signature();
  int slot();
}
