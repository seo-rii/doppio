package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_14)
public class SimpleElementVisitor9<R, P> extends SimpleElementVisitor8<R, P> {
  protected SimpleElementVisitor9() {}
  protected SimpleElementVisitor9(R fallback) { super(fallback); }

  @Override public R visitModule(ModuleElement e, P p) { return defaultAction(e, p); }
}
