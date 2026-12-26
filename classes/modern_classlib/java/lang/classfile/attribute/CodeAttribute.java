package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioBuilders;
import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
public sealed interface CodeAttribute extends Attribute<CodeAttribute>, CodeModel permits
    DoppioBuilders.CodeValue, DoppioClassReader.CodeValue {
  int maxLocals();
  int maxStack();
  int codeLength();
  byte[] codeArray();
  int labelToBci(Label label);
}
