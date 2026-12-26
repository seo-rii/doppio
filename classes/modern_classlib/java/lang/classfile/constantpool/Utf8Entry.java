package java.lang.classfile.constantpool;

import jdk.internal.doppio.classfile.DoppioConstantPool;
import java.lang.constant.ClassDesc;
import java.lang.constant.MethodTypeDesc;
public sealed interface Utf8Entry extends CharSequence, AnnotationConstantValueEntry permits DoppioConstantPool.Utf {
  String stringValue();
  boolean equalsString(String value);
  boolean isFieldType(ClassDesc descriptor);
  boolean isMethodType(MethodTypeDesc descriptor);
}
