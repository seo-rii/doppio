package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
public sealed interface StringEntry extends ConstantValueEntry permits DoppioConstantPool.StringValue {
  Utf8Entry utf8();
  String stringValue();
  boolean equalsString(String value);
}
