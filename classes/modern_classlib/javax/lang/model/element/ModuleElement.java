package javax.lang.model.element;

import java.util.List;
import javax.lang.model.type.TypeMirror;

public interface ModuleElement extends Element, QualifiedNameable {
  TypeMirror asType();
  Name getQualifiedName();
  Name getSimpleName();
  List<? extends Element> getEnclosedElements();
  boolean isOpen();
  boolean isUnnamed();
  Element getEnclosingElement();
  List<? extends Directive> getDirectives();

  enum DirectiveKind { REQUIRES, EXPORTS, OPENS, USES, PROVIDES }

  interface Directive {
    DirectiveKind getKind();
    <R, P> R accept(DirectiveVisitor<R, P> visitor, P parameter);
  }

  interface RequiresDirective extends Directive {
    boolean isStatic();
    boolean isTransitive();
    ModuleElement getDependency();
  }

  interface ExportsDirective extends Directive {
    PackageElement getPackage();
    List<? extends ModuleElement> getTargetModules();
  }

  interface OpensDirective extends Directive {
    PackageElement getPackage();
    List<? extends ModuleElement> getTargetModules();
  }

  interface UsesDirective extends Directive {
    TypeElement getService();
  }

  interface ProvidesDirective extends Directive {
    TypeElement getService();
    List<? extends TypeElement> getImplementations();
  }

  interface DirectiveVisitor<R, P> {
    default R visit(Directive directive) { return directive.accept(this, null); }
    default R visit(Directive directive, P parameter) { return directive.accept(this, parameter); }

    R visitRequires(RequiresDirective directive, P parameter);
    R visitExports(ExportsDirective directive, P parameter);
    R visitOpens(OpensDirective directive, P parameter);
    R visitUses(UsesDirective directive, P parameter);
    R visitProvides(ProvidesDirective directive, P parameter);

    default R visitUnknown(Directive directive, P parameter) {
      throw new UnknownDirectiveException(directive, parameter);
    }
  }
}
