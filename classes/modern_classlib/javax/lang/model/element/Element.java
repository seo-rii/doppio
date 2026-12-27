package javax.lang.model.element;

import java.lang.annotation.Annotation;
import java.util.List;
import java.util.Set;
import javax.lang.model.AnnotatedConstruct;
import javax.lang.model.type.TypeMirror;

public interface Element extends AnnotatedConstruct {
  TypeMirror asType();
  ElementKind getKind();
  Set<Modifier> getModifiers();
  Name getSimpleName();
  Element getEnclosingElement();
  List<? extends Element> getEnclosedElements();
  boolean equals(Object other);
  int hashCode();
  List<? extends AnnotationMirror> getAnnotationMirrors();
  <A extends Annotation> A getAnnotation(Class<A> annotation);
  <A extends Annotation> A[] getAnnotationsByType(Class<A> annotation);
  <R, P> R accept(ElementVisitor<R, P> visitor, P p);
}
