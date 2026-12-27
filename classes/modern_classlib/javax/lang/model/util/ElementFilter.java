package javax.lang.model.util;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;
import javax.lang.model.element.*;
import javax.lang.model.element.ModuleElement.*;

public class ElementFilter {
  private ElementFilter() {}

  private static <E extends Element, C extends Collection<E>> C matching(
      Iterable<? extends Element> elements, Class<E> type, Predicate<ElementKind> select, C result) {
    for (Element element : elements) {
      if (select.test(element.getKind())) result.add(type.cast(element));
    }
    return result;
  }

  public static List<VariableElement> fieldsIn(Iterable<? extends Element> elements) {
    return matching(elements, VariableElement.class, ElementKind::isField, new ArrayList<>());
  }

  public static Set<VariableElement> fieldsIn(Set<? extends Element> elements) {
    return matching(elements, VariableElement.class, ElementKind::isField, new LinkedHashSet<>());
  }

  public static List<RecordComponentElement> recordComponentsIn(Iterable<? extends Element> elements) {
    return matching(elements, RecordComponentElement.class, k -> k == ElementKind.RECORD_COMPONENT, new ArrayList<>());
  }

  public static Set<RecordComponentElement> recordComponentsIn(Set<? extends Element> elements) {
    return matching(elements, RecordComponentElement.class, k -> k == ElementKind.RECORD_COMPONENT, new LinkedHashSet<>());
  }

  public static List<ExecutableElement> constructorsIn(Iterable<? extends Element> elements) {
    return matching(elements, ExecutableElement.class, k -> k == ElementKind.CONSTRUCTOR, new ArrayList<>());
  }

  public static Set<ExecutableElement> constructorsIn(Set<? extends Element> elements) {
    return matching(elements, ExecutableElement.class, k -> k == ElementKind.CONSTRUCTOR, new LinkedHashSet<>());
  }

  public static List<ExecutableElement> methodsIn(Iterable<? extends Element> elements) {
    return matching(elements, ExecutableElement.class, k -> k == ElementKind.METHOD, new ArrayList<>());
  }

  public static Set<ExecutableElement> methodsIn(Set<? extends Element> elements) {
    return matching(elements, ExecutableElement.class, k -> k == ElementKind.METHOD, new LinkedHashSet<>());
  }

  public static List<TypeElement> typesIn(Iterable<? extends Element> elements) {
    return matching(elements, TypeElement.class, ElementKind::isDeclaredType, new ArrayList<>());
  }

  public static Set<TypeElement> typesIn(Set<? extends Element> elements) {
    return matching(elements, TypeElement.class, ElementKind::isDeclaredType, new LinkedHashSet<>());
  }

  public static List<PackageElement> packagesIn(Iterable<? extends Element> elements) {
    return matching(elements, PackageElement.class, k -> k == ElementKind.PACKAGE, new ArrayList<>());
  }

  public static Set<PackageElement> packagesIn(Set<? extends Element> elements) {
    return matching(elements, PackageElement.class, k -> k == ElementKind.PACKAGE, new LinkedHashSet<>());
  }

  public static List<ModuleElement> modulesIn(Iterable<? extends Element> elements) {
    return matching(elements, ModuleElement.class, k -> k == ElementKind.MODULE, new ArrayList<>());
  }

  public static Set<ModuleElement> modulesIn(Set<? extends Element> elements) {
    return matching(elements, ModuleElement.class, k -> k == ElementKind.MODULE, new LinkedHashSet<>());
  }

  private static <D extends Directive> List<D> directives(
      Iterable<? extends Directive> input, DirectiveKind kind, Class<D> type) {
    List<D> result = new ArrayList<>();
    for (Directive directive : input) {
      if (directive.getKind() == kind) result.add(type.cast(directive));
    }
    return result;
  }

  public static List<ExportsDirective> exportsIn(Iterable<? extends Directive> directives) {
    return directives(directives, DirectiveKind.EXPORTS, ExportsDirective.class);
  }

  public static List<OpensDirective> opensIn(Iterable<? extends Directive> directives) {
    return directives(directives, DirectiveKind.OPENS, OpensDirective.class);
  }

  public static List<ProvidesDirective> providesIn(Iterable<? extends Directive> directives) {
    return directives(directives, DirectiveKind.PROVIDES, ProvidesDirective.class);
  }

  public static List<RequiresDirective> requiresIn(Iterable<? extends Directive> directives) {
    return directives(directives, DirectiveKind.REQUIRES, RequiresDirective.class);
  }

  public static List<UsesDirective> usesIn(Iterable<? extends Directive> directives) {
    return directives(directives, DirectiveKind.USES, UsesDirective.class);
  }
}
