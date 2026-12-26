package java.lang.classfile;

import java.lang.classfile.instruction.ExceptionCatch;
import java.util.List;
import java.util.Optional;

public sealed interface CodeModel extends CompoundElement<CodeElement>, AttributedElement, MethodElement permits
    java.lang.classfile.attribute.CodeAttribute {
  Optional<MethodModel> parent();
  List<ExceptionCatch> exceptionHandlers();
}
