package javax.lang.model.util;

import java.io.Writer;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import javax.lang.model.AnnotatedConstruct;
import javax.lang.model.element.*;
import javax.tools.JavaFileObject;

public interface Elements {
  enum DocCommentKind { END_OF_LINE, TRADITIONAL }

  enum Origin {
    EXPLICIT, MANDATED, SYNTHETIC;
    public boolean isDeclared() { return this != SYNTHETIC; }
  }

  PackageElement getPackageElement(CharSequence name);
  default PackageElement getPackageElement(ModuleElement module, CharSequence name) { return null; }

  default Set<? extends PackageElement> getAllPackageElements(CharSequence name) {
    Set<? extends ModuleElement> modules = getAllModuleElements();
    if (modules.isEmpty()) {
      PackageElement match = getPackageElement(name);
      return match == null ? Collections.emptySet() : Collections.singleton(match);
    }
    Set<PackageElement> result = new LinkedHashSet<>();
    for (ModuleElement module : modules) {
      PackageElement match = getPackageElement(module, name);
      if (match != null) result.add(match);
    }
    return Collections.unmodifiableSet(result);
  }

  TypeElement getTypeElement(CharSequence name);
  default TypeElement getTypeElement(ModuleElement module, CharSequence name) { return null; }

  default Set<? extends TypeElement> getAllTypeElements(CharSequence name) {
    Set<? extends ModuleElement> modules = getAllModuleElements();
    if (modules.isEmpty()) {
      TypeElement match = getTypeElement(name);
      return match == null ? Collections.emptySet() : Collections.singleton(match);
    }
    Set<TypeElement> result = new LinkedHashSet<>();
    for (ModuleElement module : modules) {
      TypeElement match = getTypeElement(module, name);
      if (match != null) result.add(match);
    }
    return Collections.unmodifiableSet(result);
  }

  default ModuleElement getModuleElement(CharSequence name) { return null; }
  default Set<? extends ModuleElement> getAllModuleElements() { return Collections.emptySet(); }
  Map<? extends ExecutableElement, ? extends AnnotationValue> getElementValuesWithDefaults(AnnotationMirror annotation);
  String getDocComment(Element element);
  default DocCommentKind getDocCommentKind(Element element) { return null; }
  boolean isDeprecated(Element element);
  default Origin getOrigin(Element element) { return Origin.EXPLICIT; }
  default Origin getOrigin(AnnotatedConstruct element, AnnotationMirror annotation) { return Origin.EXPLICIT; }
  default Origin getOrigin(ModuleElement module, ModuleElement.Directive directive) { return Origin.EXPLICIT; }
  default boolean isBridge(ExecutableElement method) { return false; }
  Name getBinaryName(TypeElement type);
  PackageElement getPackageOf(Element element);
  default ModuleElement getModuleOf(Element element) { return null; }
  List<? extends Element> getAllMembers(TypeElement type);

  default TypeElement getOutermostTypeElement(Element element) {
    ElementKind kind = element.getKind();
    if (kind == ElementKind.PACKAGE || kind == ElementKind.MODULE || kind == ElementKind.OTHER) return null;
    for (Element current = element; ; current = current.getEnclosingElement()) {
      if (current.getKind().isDeclaredType()) {
        TypeElement type = (TypeElement) current;
        if (type.getNestingKind() == NestingKind.TOP_LEVEL) return type;
      }
    }
  }

  List<? extends AnnotationMirror> getAllAnnotationMirrors(Element element);
  boolean hides(Element hider, Element hidden);
  boolean overrides(ExecutableElement method, ExecutableElement overridden, TypeElement owner);
  String getConstantExpression(Object value);
  void printElements(Writer writer, Element... elements);
  Name getName(CharSequence name);
  boolean isFunctionalInterface(TypeElement type);
  default boolean isAutomaticModule(ModuleElement module) { return false; }

  default TypeElement getEnumConstantBody(VariableElement variable) {
    if (variable.getKind() != ElementKind.ENUM_CONSTANT)
      throw new IllegalArgumentException("Argument not an enum constant");
    throw new UnsupportedOperationException();
  }

  default RecordComponentElement recordComponentFor(ExecutableElement accessor) {
    Element parent = accessor.getEnclosingElement();
    if (parent.getKind() == ElementKind.RECORD) {
      for (RecordComponentElement component : ElementFilter.recordComponentsIn(parent.getEnclosedElements())) {
        if (Objects.equals(accessor, component.getAccessor())) return component;
      }
    }
    return null;
  }

  default boolean isCanonicalConstructor(ExecutableElement constructor) { return false; }
  default boolean isCompactConstructor(ExecutableElement constructor) { return false; }
  default JavaFileObject getFileObjectOf(Element element) { throw new UnsupportedOperationException(); }
}
