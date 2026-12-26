package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.Label;

public sealed interface SwitchCase permits DoppioClassReader.SwitchCaseValue {
  int caseValue();
  Label target();
  static SwitchCase of(int value, Label target) {
    return DoppioClassReader.switchCase(value, target);
  }
}
