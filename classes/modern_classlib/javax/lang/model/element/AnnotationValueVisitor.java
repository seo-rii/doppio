package javax.lang.model.element;

import java.util.List;
import javax.lang.model.type.TypeMirror;

public interface AnnotationValueVisitor<R, P> {
  R visit(AnnotationValue value, P p);
  default R visit(AnnotationValue value) { return visit(value, null); }
  R visitBoolean(boolean value, P p);
  R visitByte(byte value, P p);
  R visitChar(char value, P p);
  R visitDouble(double value, P p);
  R visitFloat(float value, P p);
  R visitInt(int value, P p);
  R visitLong(long value, P p);
  R visitShort(short value, P p);
  R visitString(String value, P p);
  R visitType(TypeMirror value, P p);
  R visitEnumConstant(VariableElement value, P p);
  R visitAnnotation(AnnotationMirror value, P p);
  R visitArray(List<? extends AnnotationValue> value, P p);
  R visitUnknown(AnnotationValue value, P p);
}
