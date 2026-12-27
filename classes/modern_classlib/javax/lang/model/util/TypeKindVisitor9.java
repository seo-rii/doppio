package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.type.NoType;

@SupportedSourceVersion(SourceVersion.RELEASE_14)
public class TypeKindVisitor9<R, P> extends TypeKindVisitor8<R, P> {
  protected TypeKindVisitor9() {}
  protected TypeKindVisitor9(R fallback) { super(fallback); }

  @Override public R visitNoTypeAsModule(NoType t, P p) { return defaultAction(t, p); }
}
