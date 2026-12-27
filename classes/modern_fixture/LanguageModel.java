package classes.modern_test;

import java.lang.annotation.Annotation;
import java.util.*;
import javax.lang.model.AnnotatedConstruct;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;
import javax.lang.model.element.ModuleElement.*;
import javax.lang.model.type.*;
import javax.lang.model.util.*;

public final class LanguageModel {
  static void check(boolean valid) {
    if (!valid) throw new AssertionError();
  }

  static void versions() {
    SourceVersion current = SourceVersion.latest();
    check(current == SourceVersion.latestSupported());
    int converted = 0;
    for (int n = 0; n <= current.ordinal(); n++) {
      SourceVersion release = SourceVersion.valueOf("RELEASE_" + n);
      check(release.ordinal() == n);
      if (n < 6) check(release.runtimeVersion() == null);
      else {
        check(release.runtimeVersion().feature() == n);
        check(SourceVersion.valueOf(Runtime.Version.parse(n + ".1")) == release);
        converted++;
      }
      check(SourceVersion.isKeyword("strictfp", release) == (n >= 2));
      check(SourceVersion.isKeyword("assert", release) == (n >= 4));
      check(SourceVersion.isKeyword("enum", release) == (n >= 5));
      check(SourceVersion.isKeyword("_", release) == (n >= 9));
      check(SourceVersion.isName("x.enum", release) == (n < 5));
    }
    try {
      SourceVersion.valueOf(Runtime.Version.parse("" + (current.ordinal() + 1)));
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    String name = new String(Character.toChars(0x10400)) + "x$";
    check(SourceVersion.isIdentifier(name) && SourceVersion.isName("org." + name));
    check(!SourceVersion.isName("x..y") && !SourceVersion.isName("x.") && !SourceVersion.isName(".p"));
    check(SourceVersion.isIdentifier("int") && !SourceVersion.isName("int"));
    check(!SourceVersion.isKeyword("record") && SourceVersion.isKeyword("true"));
    System.out.println("SOURCE|latest=" + current + "|converted=" + converted + "|qualified=true");
  }

  static void kinds() {
    int fingerprint = 1;
    for (ElementKind k : ElementKind.values()) {
      fingerprint = 31 * fingerprint + k.name().hashCode();
      for (boolean b : new boolean[]{k.isClass(), k.isInterface(), k.isField(), k.isDeclaredType(),
          k.isExecutable(), k.isInitializer(), k.isVariable()}) fingerprint = 31 * fingerprint + (b ? 1 : 0);
    }
    for (TypeKind k : TypeKind.values()) fingerprint = 31 * fingerprint + k.name().hashCode() + (k.isPrimitive() ? 1 : 0);
    for (Modifier m : Modifier.values()) fingerprint = 31 * fingerprint + m.toString().hashCode();
    check(Modifier.NON_SEALED.toString().equals("non-sealed"));
    System.out.println("KINDS|elements=" + ElementKind.values().length + "|types=" + TypeKind.values().length +
        "|modifiers=" + Modifier.values().length + "|fingerprint=" + fingerprint);
  }

  static class Metadata implements AnnotatedConstruct {
    public List<? extends AnnotationMirror> getAnnotationMirrors() { return Collections.emptyList(); }
    public <A extends Annotation> A getAnnotation(Class<A> type) { return null; }
    public <A extends Annotation> A[] getAnnotationsByType(Class<A> type) { throw new UnsupportedOperationException(); }
  }

  static abstract class Item extends Metadata implements Element {
    final ElementKind kind;
    final List<Element> enclosed = new ArrayList<>();
    Item(ElementKind kind) { this.kind = kind; }
    public ElementKind getKind() { return kind; }
    public TypeMirror asType() { return null; }
    public Set<Modifier> getModifiers() { return Collections.emptySet(); }
    public Name getSimpleName() { return null; }
    public Element getEnclosingElement() { return null; }
    public List<Element> getEnclosedElements() { return enclosed; }
    public String toString() { return kind.name(); }
  }

  static class Member extends Item implements RecordComponentElement {
    Member() { super(ElementKind.RECORD_COMPONENT); }
    public ExecutableElement getAccessor() { return null; }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitRecordComponent(this, p); }
  }

  static class Variable extends Item implements VariableElement {
    Variable(ElementKind kind) { super(kind); }
    public Object getConstantValue() { return null; }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitVariable(this, p); }
  }

  static class Parameter extends Item implements TypeParameterElement {
    Parameter() { super(ElementKind.TYPE_PARAMETER); }
    public Element getGenericElement() { return null; }
    public List<? extends TypeMirror> getBounds() { return Collections.emptyList(); }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitTypeParameter(this, p); }
  }

  static class RecordType extends Item implements TypeElement {
    RecordType() { super(ElementKind.RECORD); }
    public NestingKind getNestingKind() { return NestingKind.TOP_LEVEL; }
    public Name getQualifiedName() { return null; }
    public TypeMirror getSuperclass() { return null; }
    public List<? extends TypeMirror> getInterfaces() { return Collections.emptyList(); }
    public List<? extends TypeParameterElement> getTypeParameters() { return Collections.singletonList(new Parameter()); }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitType(this, p); }
  }

  static class Descriptor extends Item implements ModuleElement {
    Descriptor() { super(ElementKind.MODULE); }
    public Name getQualifiedName() { return null; }
    public boolean isOpen() { return false; }
    public boolean isUnnamed() { return false; }
    public List<Directive> getDirectives() { return Collections.emptyList(); }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitModule(this, p); }
  }

  static final class Dependency implements RequiresDirective {
    public boolean isStatic() { return false; }
    public boolean isTransitive() { return true; }
    public ModuleElement getDependency() { return null; }
    public DirectiveKind getKind() { return DirectiveKind.REQUIRES; }
    public <R, P> R accept(DirectiveVisitor<R, P> visitor, P p) { return visitor.visitRequires(this, p); }
    public String toString() { return "dependency"; }
  }

  static void directives() {
    var req = new Dependency();
    var visitor = new DirectiveVisitor<String, String>() {
      public String visitRequires(RequiresDirective d, String p) { return p + "/" + d.isTransitive(); }
      public String visitExports(ExportsDirective d, String p) { throw new AssertionError(); }
      public String visitOpens(OpensDirective d, String p) { throw new AssertionError(); }
      public String visitUses(UsesDirective d, String p) { throw new AssertionError(); }
      public String visitProvides(ProvidesDirective d, String p) { throw new AssertionError(); }
    };
    check(visitor.visit(req).equals("null/true") && visitor.visit(req, "a").equals("a/true"));
    var entries = Arrays.asList(req, req);
    check(ElementFilter.requiresIn(entries).equals(entries));
    check(ElementFilter.exportsIn(entries).isEmpty() && ElementFilter.opensIn(entries).isEmpty());
    check(ElementFilter.usesIn(entries).isEmpty() && ElementFilter.providesIn(entries).isEmpty());
    try {
      visitor.visitUnknown(req, "arg");
      throw new AssertionError();
    } catch (UnknownDirectiveException e) {
      check(e.getUnknownDirective() == req && "arg".equals(e.getArgument()));
      System.out.println("DIRECTIVES|kinds=" + DirectiveKind.values().length + "|error=" + e.getMessage());
    }
  }

  static void elements() {
    Descriptor module = new Descriptor();
    RecordType record = new RecordType();
    Member member = new Member();
    Variable binding = new Variable(ElementKind.BINDING_VARIABLE);
    module.enclosed.add(record);
    record.enclosed.add(member);
    record.enclosed.add(binding);
    List<Element> all = Arrays.asList(module, member, record, binding, member);
    check(record.getPermittedSubclasses().isEmpty() && record.getRecordComponents().isEmpty());
    check(ElementFilter.modulesIn(all).equals(Collections.singletonList(module)));
    check(ElementFilter.typesIn(all).equals(Collections.singletonList(record)));
    check(ElementFilter.recordComponentsIn(all).equals(Arrays.asList(member, member)));
    check(ElementFilter.recordComponentsIn(new LinkedHashSet<>(all)).equals(Collections.singleton(member)));
    check(ElementFilter.fieldsIn(all).isEmpty());
    var visitor = new ElementKindVisitor14<String, String>("ok") {
      public String visitTypeAsRecord(TypeElement e, String p) { return "record"; }
      public String visitVariableAsBindingVariable(VariableElement e, String p) { return "binding"; }
    };
    check(visitor.visit(module).equals("ok") && visitor.visit(member).equals("ok"));
    check(visitor.visit(binding).equals("binding") && visitor.visit(record).equals("record"));
    try {
      new ElementKindVisitor9<String, String>("old") {}.visit(record, "arg");
      throw new AssertionError();
    } catch (UnknownElementException e) {
      check(e.getUnknownElement() == record && "arg".equals(e.getArgument()));
    }
    System.out.println("ELEMENTS|filters=5|record=true|binding=true|unknown=true");
    List<ElementKind> order = new ArrayList<>();
    new ElementScanner14<Void, Void>() {
      @Override public Void scan(Element e, Void p) {
        order.add(e.getKind());
        return super.scan(e, p);
      }
    }.scan(module);
    System.out.println("SCAN|order=" + order);
  }

  static final class ModuleType extends Metadata implements NoType {
    public TypeKind getKind() { return TypeKind.MODULE; }
    public <R, P> R accept(TypeVisitor<R, P> v, P p) { return v.visitNoType(this, p); }
  }

  static void visitors() {
    var type = new ModuleType();
    check("module".equals(new TypeKindVisitor9<String, Void>("module") {}.visit(type)));
    check("type".equals(new SimpleTypeVisitor14<String, Void>("type") {}.visit(type)));
    check("value".equals(new SimpleAnnotationValueVisitor14<String, Void>("value") {}.visitBoolean(true, null)));
    check(Elements.Origin.MANDATED.isDeclared() && !Elements.Origin.SYNTHETIC.isDeclared());
    System.out.println("VISITORS|module=true|type=true|value=true|origin=true");
  }

  public static void main(String[] args) {
    versions();
    kinds();
    directives();
    elements();
    visitors();
  }
}
