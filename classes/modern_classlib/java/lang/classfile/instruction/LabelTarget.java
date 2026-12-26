package java.lang.classfile.instruction;

import jdk.internal.doppio.classfile.DoppioClassReader;
import java.lang.classfile.*;

public sealed interface LabelTarget extends PseudoInstruction permits DoppioClassReader.LabelTargetValue {
  Label label();
}
