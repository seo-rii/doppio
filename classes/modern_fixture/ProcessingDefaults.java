package classes.modern_test;

import java.lang.annotation.*;
import java.util.*;
import javax.annotation.processing.*;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.util.Elements;
import javax.lang.model.util.Types;
import javax.tools.Diagnostic.Kind;

@Generated("test")
public final class ProcessingDefaults implements ProcessingEnvironment, Messager, RoundEnvironment {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  public Map<String, String> getOptions() { return Collections.emptyMap(); }
  public Messager getMessager() { return this; }
  public Filer getFiler() { throw new AssertionError(); }
  public Elements getElementUtils() { throw new AssertionError(); }
  public Types getTypeUtils() { throw new AssertionError(); }
  public SourceVersion getSourceVersion() { return SourceVersion.latest(); }
  public Locale getLocale() { return Locale.ROOT; }

  final List<String> messages = new ArrayList<>();
  public void printMessage(Kind kind, CharSequence message) { messages.add(kind + "/" + message); }
  public void printMessage(Kind kind, CharSequence message, Element element) {
    check(element == a);
    messages.add(kind + "/" + message + "/" + element);
  }
  public void printMessage(Kind k, CharSequence s, Element e, AnnotationMirror m) { throw new AssertionError(); }
  public void printMessage(Kind k, CharSequence s, Element e, AnnotationMirror m, AnnotationValue v) {
    throw new AssertionError();
  }

  static final class Token implements TypeElement {
    final String label;
    Token(String label) { this.label = label; }
    public String toString() { return label; }
    public Name getSimpleName() { return null; }
    public Name getQualifiedName() { return null; }
    public ElementKind getKind() { return ElementKind.ANNOTATION_TYPE; }
    public TypeMirror asType() { return null; }
    public TypeMirror getSuperclass() { return null; }
    public List<TypeMirror> getInterfaces() { return Collections.emptyList(); }
    public List<TypeParameterElement> getTypeParameters() { return Collections.emptyList(); }
    public List<Element> getEnclosedElements() { return Collections.emptyList(); }
    public Element getEnclosingElement() { return null; }
    public Set<Modifier> getModifiers() { return Collections.emptySet(); }
    public NestingKind getNestingKind() { return NestingKind.TOP_LEVEL; }
    public List<AnnotationMirror> getAnnotationMirrors() { return Collections.emptyList(); }
    public <A extends Annotation> A getAnnotation(Class<A> t) { return null; }
    public <A extends Annotation> A[] getAnnotationsByType(Class<A> t) { throw new AssertionError(); }
    public <R, P> R accept(ElementVisitor<R, P> visitor, P p) { return visitor.visitType(this, p); }
  }

  final Token a = new Token("a"), b = new Token("b"), c = new Token("c");
  public boolean processingOver() { return false; }
  public boolean errorRaised() { return false; }
  public Set<? extends Element> getRootElements() { return Collections.emptySet(); }
  public Set<? extends Element> getElementsAnnotatedWith(TypeElement type) {
    return new LinkedHashSet<>(type == a ? Arrays.asList(a, c) : Arrays.asList(c, b));
  }
  public Set<? extends Element> getElementsAnnotatedWith(Class<? extends Annotation> type) {
    return getElementsAnnotatedWith(type == Override.class ? b : a);
  }

  void run() throws Exception {
    check(Generated.class.getAnnotation(Retention.class).value() == RetentionPolicy.SOURCE);
    check(Generated.class.isAnnotationPresent(Documented.class));
    check(Generated.class.getMethod("date").getDefaultValue().equals(""));
    check(Generated.class.getMethod("comments").getDefaultValue().equals(""));
    check(Generated.class.getMethod("value").getDefaultValue() == null);
    check(!getClass().isAnnotationPresent(Generated.class) && !isPreviewEnabled());
    System.out.println("GENERATED|source=true|targets=" + Arrays.toString(Generated.class.getAnnotation(Target.class).value()));
    printError("1"); printError("2", a); printWarning("3"); printWarning("4", a); printNote("5"); printNote("6", a);
    System.out.println("MESSAGES|" + messages);
    var direct = getElementsAnnotatedWithAny(a, b, a);
    var byClass = getElementsAnnotatedWithAny(new LinkedHashSet<>(Arrays.asList(Override.class, Deprecated.class)));
    check(getElementsAnnotatedWithAny().isEmpty() && getElementsAnnotatedWithAny(Collections.emptySet()).isEmpty());
    for (var values : Arrays.asList(direct, byClass)) {
      try {
        values.clear();
        throw new AssertionError();
      } catch (UnsupportedOperationException expected) {}
    }
    System.out.println("ROUND|direct=" + direct + "|classes=" + byClass + "|modifiable=false");
  }

  public static void main(String[] args) throws Exception { new ProcessingDefaults().run(); }
}
