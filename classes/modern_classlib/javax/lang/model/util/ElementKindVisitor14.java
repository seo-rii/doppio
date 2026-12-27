package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_25)
public class ElementKindVisitor14<R, P> extends ElementKindVisitor9<R, P> {
  protected ElementKindVisitor14() {}
  protected ElementKindVisitor14(R fallback) { super(fallback); }

  @Override public R visitRecordComponent(RecordComponentElement e, P p) { return defaultAction(e, p); }
  @Override public R visitTypeAsRecord(TypeElement e, P p) { return defaultAction(e, p); }
  @Override public R visitVariableAsBindingVariable(VariableElement e, P p) { return defaultAction(e, p); }
}
