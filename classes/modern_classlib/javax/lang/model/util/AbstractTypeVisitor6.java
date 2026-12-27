package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.type.*;

@SupportedSourceVersion(SourceVersion.RELEASE_6)
public abstract class AbstractTypeVisitor6<R, P> implements TypeVisitor<R, P> {
  @Deprecated(since = "9")
  protected AbstractTypeVisitor6() {}

  @Override public final R visit(TypeMirror t, P p) { return t.accept(this, p); }
  @Override public final R visit(TypeMirror t) { return t.accept(this, null); }
  @Override public R visitUnion(UnionType t, P p) { return visitUnknown(t, p); }
  @Override public R visitIntersection(IntersectionType t, P p) { return visitUnknown(t, p); }
  @Override public R visitUnknown(TypeMirror t, P p) { throw new UnknownTypeException(t, p); }
}
