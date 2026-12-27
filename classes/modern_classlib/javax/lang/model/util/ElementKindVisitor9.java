package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_14)
public class ElementKindVisitor9<R, P> extends ElementKindVisitor8<R, P> {
  protected ElementKindVisitor9() {}
  protected ElementKindVisitor9(R fallback) { super(fallback); }

  @Override public R visitModule(ModuleElement e, P p) { return defaultAction(e, p); }
}
