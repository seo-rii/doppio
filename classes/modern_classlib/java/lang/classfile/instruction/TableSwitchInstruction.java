package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;
import java.util.List;

public sealed interface TableSwitchInstruction extends Instruction permits DoppioClassReader.TableSwitchValue {
  int lowValue();
  int highValue();
  Label defaultTarget();
  List<SwitchCase> cases();
  static TableSwitchInstruction of(int low, int high, Label defaultTarget, List<SwitchCase> cases) {
    return DoppioClassReader.tableSwitch(low, high, defaultTarget, cases);
  }
}
