package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
import java.util.List;

public sealed interface LookupSwitchInstruction extends Instruction permits DoppioClassReader.LookupSwitchValue {
  Label defaultTarget();
  List<SwitchCase> cases();
  static LookupSwitchInstruction of(Label defaultTarget, List<SwitchCase> cases) {
    return DoppioClassReader.lookupSwitch(defaultTarget, cases);
  }
}
