package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioMetadataAttributes;
import java.lang.classfile.Attribute;
import java.lang.classfile.ClassElement;
import java.lang.classfile.constantpool.Utf8Entry;

public sealed interface CompilationIDAttribute extends Attribute<CompilationIDAttribute>, ClassElement permits
    DoppioMetadataAttributes.CompilationValue {
  Utf8Entry compilationId();
  static CompilationIDAttribute of(Utf8Entry value) { return DoppioMetadataAttributes.compilationId(value); }
  static CompilationIDAttribute of(String value) { return DoppioMetadataAttributes.compilationId(value); }
}
