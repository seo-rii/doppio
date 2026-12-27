package javax.annotation.processing;

import java.lang.annotation.Annotation;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import javax.lang.model.element.Element;
import javax.lang.model.element.TypeElement;

public interface RoundEnvironment {
  boolean processingOver();
  boolean errorRaised();
  Set<? extends Element> getRootElements();
  Set<? extends Element> getElementsAnnotatedWith(TypeElement annotation);
  Set<? extends Element> getElementsAnnotatedWith(Class<? extends Annotation> annotation);

  default Set<? extends Element> getElementsAnnotatedWithAny(TypeElement... annotations) {
    Set<Element> elements = new LinkedHashSet<>();
    for (TypeElement annotation : annotations) elements.addAll(getElementsAnnotatedWith(annotation));
    return Collections.unmodifiableSet(elements);
  }

  default Set<? extends Element> getElementsAnnotatedWithAny(Set<Class<? extends Annotation>> annotations) {
    Set<Element> elements = new LinkedHashSet<>();
    for (Class<? extends Annotation> annotation : annotations) elements.addAll(getElementsAnnotatedWith(annotation));
    return Collections.unmodifiableSet(elements);
  }
}
