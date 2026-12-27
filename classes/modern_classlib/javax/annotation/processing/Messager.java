package javax.annotation.processing;

import javax.lang.model.element.AnnotationMirror;
import javax.lang.model.element.AnnotationValue;
import javax.lang.model.element.Element;
import javax.tools.Diagnostic.Kind;

public interface Messager {
  void printMessage(Kind kind, CharSequence message);
  void printMessage(Kind kind, CharSequence message, Element element);
  void printMessage(Kind kind, CharSequence message, Element element, AnnotationMirror annotation);
  void printMessage(Kind kind, CharSequence message, Element element, AnnotationMirror annotation, AnnotationValue value);

  default void printError(CharSequence message) { printMessage(Kind.ERROR, message); }
  default void printError(CharSequence message, Element element) { printMessage(Kind.ERROR, message, element); }
  default void printWarning(CharSequence message) { printMessage(Kind.WARNING, message); }
  default void printWarning(CharSequence message, Element element) { printMessage(Kind.WARNING, message, element); }
  default void printNote(CharSequence message) { printMessage(Kind.NOTE, message); }
  default void printNote(CharSequence message, Element element) { printMessage(Kind.NOTE, message, element); }
}
