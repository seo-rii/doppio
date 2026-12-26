package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
import java.lang.classfile.constantpool.Utf8Entry;
public sealed interface SourceFileAttribute extends Attribute<SourceFileAttribute>, ClassElement permits
    DoppioClassReader.SourceFileValue {
  Utf8Entry sourceFile();
  static SourceFileAttribute of(String sourceFile) { return DoppioClassReader.sourceFile(sourceFile); }
  static SourceFileAttribute of(Utf8Entry sourceFile) { return DoppioClassReader.sourceFile(sourceFile); }
}
