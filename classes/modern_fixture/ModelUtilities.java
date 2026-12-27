package classes.modern_test;

import java.io.Writer;
import java.lang.annotation.Annotation;
import java.util.*;
import javax.lang.model.element.*;
import javax.lang.model.type.*;
import javax.lang.model.util.*;

/** Test concrete interface defaults without delegating them to a compiler. */
public final class ModelUtilities implements Elements, Types {
  static void check(boolean valid) {
    if (!valid) throw new AssertionError();
  }

  static void rejects(Class<?> kind, Runnable action) {
    try {
      action.run();
      throw new AssertionError();
    } catch (RuntimeException error) {
      if (error.getClass() != kind) throw error;
    }
  }

  static final class Identifier implements Name {
    final String name;
    Identifier(String name) { this.name = name; }
    public int length() { return name.length(); }
    public char charAt(int index) { return name.charAt(index); }
    public CharSequence subSequence(int start, int end) { return name.subSequence(start, end); }
    public boolean contentEquals(CharSequence value) { return name.contentEquals(value); }
    public String toString() { return name; }
  }

  static final class Symbol implements VariableElement {
    final ElementKind kind;
    final Name name;
    Symbol(ElementKind kind, String name) { this.kind = kind; this.name = new Identifier(name); }
    public TypeMirror asType() { return null; }
    public Object getConstantValue() { return null; }
    public ElementKind getKind() { return kind; }
    public Set<Modifier> getModifiers() { return Collections.emptySet(); }
    public Name getSimpleName() { return name; }
    public Element getEnclosingElement() { return null; }
    public List<Element> getEnclosedElements() { return Collections.emptyList(); }
    public List<AnnotationMirror> getAnnotationMirrors() { return Collections.emptyList(); }
    public <A extends Annotation> A getAnnotation(Class<A> type) { return null; }
    public <A extends Annotation> A[] getAnnotationsByType(Class<A> type) { throw new UnsupportedOperationException(); }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitVariable(this, p); }
  }

  public static void main(String[] args) {
    ModelUtilities tools = new ModelUtilities();
    check(tools.getModuleElement("m") == null && tools.getAllModuleElements().isEmpty());
    check(tools.getAllPackageElements("p").isEmpty() && tools.getAllTypeElements("T").isEmpty());
    check(tools.getTypeElement(null, "T") == null && tools.getPackageElement(null, "p") == null);
    check(!tools.isAutomaticModule(null) && tools.getModuleOf(null) == null);
    System.out.println("MODULES|missing=true|sets=3");
    Symbol constant = new Symbol(ElementKind.ENUM_CONSTANT, "ENUM");
    Symbol unnamed = new Symbol(ElementKind.LOCAL_VARIABLE, "");
    check(unnamed.isUnnamed() && !constant.isUnnamed());
    check(tools.getDocCommentKind(unnamed) == null && DocCommentKind.values().length == 2);
    check(tools.getOrigin(unnamed) == Origin.EXPLICIT && tools.getOrigin(unnamed, null) == Origin.EXPLICIT);
    check(!tools.isBridge(null) && !tools.isCanonicalConstructor(null) && !tools.isCompactConstructor(null));
    System.out.println("DEFAULTS|unnamed=true|comments=" + Arrays.toString(DocCommentKind.values()));
    rejects(IllegalArgumentException.class, () -> tools.getEnumConstantBody(unnamed));
    rejects(UnsupportedOperationException.class, () -> tools.getEnumConstantBody(constant));
    rejects(UnsupportedOperationException.class, () -> tools.getFileObjectOf(unnamed));
    rejects(UnsupportedOperationException.class, () -> tools.stripAnnotations(null));
    System.out.println("LIMITS|invalid=1|unsupported=3");
  }

  public PackageElement getPackageElement(CharSequence name) { return null; }
  public TypeElement getTypeElement(CharSequence name) { return null; }

  // Any unintended dependency on an abstract compiler operation fails the check.
  public Map<ExecutableElement, AnnotationValue> getElementValuesWithDefaults(AnnotationMirror a) { throw new AssertionError(); }
  public String getDocComment(Element e) { throw new AssertionError(); }
  public boolean isDeprecated(Element e) { throw new AssertionError(); }
  public Name getBinaryName(TypeElement e) { throw new AssertionError(); }
  public PackageElement getPackageOf(Element e) { throw new AssertionError(); }
  public List<Element> getAllMembers(TypeElement e) { throw new AssertionError(); }
  public List<AnnotationMirror> getAllAnnotationMirrors(Element e) { throw new AssertionError(); }
  public boolean hides(Element a, Element b) { throw new AssertionError(); }
  public boolean overrides(ExecutableElement a, ExecutableElement b, TypeElement t) { throw new AssertionError(); }
  public String getConstantExpression(Object e) { throw new AssertionError(); }
  public void printElements(Writer w, Element... e) { throw new AssertionError(); }
  public Name getName(CharSequence s) { throw new AssertionError(); }
  public boolean isFunctionalInterface(TypeElement e) { throw new AssertionError(); }
  public Element asElement(TypeMirror t) { throw new AssertionError(); }
  public boolean isSameType(TypeMirror a, TypeMirror b) { throw new AssertionError(); }
  public boolean isSubtype(TypeMirror a, TypeMirror b) { throw new AssertionError(); }
  public boolean isAssignable(TypeMirror a, TypeMirror b) { throw new AssertionError(); }
  public boolean contains(TypeMirror a, TypeMirror b) { throw new AssertionError(); }
  public boolean isSubsignature(ExecutableType a, ExecutableType b) { throw new AssertionError(); }
  public List<TypeMirror> directSupertypes(TypeMirror t) { throw new AssertionError(); }
  public TypeMirror erasure(TypeMirror t) { throw new AssertionError(); }
  public TypeElement boxedClass(PrimitiveType t) { throw new AssertionError(); }
  public PrimitiveType unboxedType(TypeMirror t) { throw new AssertionError(); }
  public TypeMirror capture(TypeMirror t) { throw new AssertionError(); }
  public PrimitiveType getPrimitiveType(TypeKind k) { throw new AssertionError(); }
  public NullType getNullType() { throw new AssertionError(); }
  public NoType getNoType(TypeKind k) { throw new AssertionError(); }
  public ArrayType getArrayType(TypeMirror t) { throw new AssertionError(); }
  public WildcardType getWildcardType(TypeMirror a, TypeMirror b) { throw new AssertionError(); }
  public DeclaredType getDeclaredType(TypeElement e, TypeMirror... types) { throw new AssertionError(); }
  public DeclaredType getDeclaredType(DeclaredType t, TypeElement e, TypeMirror... types) { throw new AssertionError(); }
  public TypeMirror asMemberOf(DeclaredType t, Element e) { throw new AssertionError(); }
}
