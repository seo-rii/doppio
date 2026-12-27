package javax.lang.model.element;

import javax.lang.model.type.TypeMirror;

public interface RecordComponentElement extends Element {
  TypeMirror asType();
  Element getEnclosingElement();
  Name getSimpleName();
  ExecutableElement getAccessor();
}
