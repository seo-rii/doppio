package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.reflect.AccessFlag;
import java.util.Set;

public sealed interface AccessFlags extends ClassElement, MethodElement, FieldElement permits
    DoppioClassReader.FlagsValue {
  int flagsMask();
  Set<AccessFlag> flags();
  boolean has(AccessFlag flag);
  AccessFlag.Location location();
}
