package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_25)
public class SimpleElementVisitor14<R, P> extends SimpleElementVisitor9<R, P> {
  protected SimpleElementVisitor14() {}
  protected SimpleElementVisitor14(R fallback) { super(fallback); }

  @Override public R visitRecordComponent(RecordComponentElement e, P p) { return defaultAction(e, p); }
}
