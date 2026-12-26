package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioDebugAttributes;
import java.lang.classfile.Attribute;
import java.lang.classfile.ClassElement;

public sealed interface SourceDebugExtensionAttribute extends Attribute<SourceDebugExtensionAttribute>, ClassElement permits
    DoppioDebugAttributes.SourceValue {
  byte[] contents();
  static SourceDebugExtensionAttribute of(byte[] contents) {
    return DoppioDebugAttributes.sourceDebugExtension(contents);
  }
}
