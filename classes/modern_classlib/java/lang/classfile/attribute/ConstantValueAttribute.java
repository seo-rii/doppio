package java.lang.classfile.attribute;

import jdk.internal.doppio.classfile.DoppioAttributes;
import java.lang.classfile.*;
import java.lang.classfile.constantpool.ConstantValueEntry;
import java.lang.constant.ConstantDesc;

public sealed interface ConstantValueAttribute extends Attribute<ConstantValueAttribute>, FieldElement permits
    DoppioAttributes.ConstantValue {
  ConstantValueEntry constant();
  static ConstantValueAttribute of(ConstantValueEntry constant) { return DoppioAttributes.constantValue(constant); }
  static ConstantValueAttribute of(ConstantDesc constant) { return DoppioAttributes.constantValue(constant); }
}
