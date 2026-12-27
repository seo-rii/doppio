package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_6)
public class ElementScanner6<R, P> extends AbstractElementVisitor6<R, P> {
  protected final R DEFAULT_VALUE;

  @Deprecated(since = "9")
  protected ElementScanner6() { this(null); }
  @Deprecated(since = "9")
  protected ElementScanner6(R fallback) { DEFAULT_VALUE = fallback; }

  public final R scan(Iterable<? extends Element> elements, P p) {
    R result = DEFAULT_VALUE;
    for (Element e : elements) result = scan(e, p);
    return result;
  }

  public R scan(Element e, P p) { return e.accept(this, p); }
  public final R scan(Element e) { return scan(e, null); }
  @Override public R visitPackage(PackageElement e, P p) { return scan(e.getEnclosedElements(), p); }
  @Override public R visitType(TypeElement e, P p) { return scan(e.getEnclosedElements(), p); }
  @Override public R visitVariable(VariableElement e, P p) {
    return e.getKind() == ElementKind.RESOURCE_VARIABLE ? visitUnknown(e, p) : scan(e.getEnclosedElements(), p);
  }
  @Override public R visitExecutable(ExecutableElement e, P p) { return scan(e.getParameters(), p); }
  @Override public R visitTypeParameter(TypeParameterElement e, P p) { return scan(e.getEnclosedElements(), p); }
  @Override public R visitRecordComponent(RecordComponentElement e, P p) { return visitUnknown(e, p); }
}
