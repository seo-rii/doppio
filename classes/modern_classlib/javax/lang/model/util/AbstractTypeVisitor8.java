package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.type.IntersectionType;

@SupportedSourceVersion(SourceVersion.RELEASE_8)
public abstract class AbstractTypeVisitor8<R, P> extends AbstractTypeVisitor7<R, P> {
  @Deprecated(since = "9")
  protected AbstractTypeVisitor8() {}

  @Override public abstract R visitIntersection(IntersectionType t, P p);
}
