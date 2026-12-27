package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_6)
public abstract class AbstractElementVisitor6<R, P> implements ElementVisitor<R, P> {
  @Deprecated(since = "9")
  protected AbstractElementVisitor6() {}

  @Override public final R visit(Element element, P p) { return element.accept(this, p); }
  @Override public final R visit(Element element) { return element.accept(this, null); }
  @Override public R visitUnknown(Element element, P p) { throw new UnknownElementException(element, p); }
  @Override public R visitModule(ModuleElement module, P p) { return visitUnknown(module, p); }
  @Override public R visitRecordComponent(RecordComponentElement component, P p) { return visitUnknown(component, p); }
}
