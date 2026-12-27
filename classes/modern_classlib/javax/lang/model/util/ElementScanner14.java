package javax.lang.model.util;

import java.util.ArrayList;
import java.util.List;
import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.*;

@SupportedSourceVersion(SourceVersion.RELEASE_25)
public class ElementScanner14<R, P> extends ElementScanner9<R, P> {
  protected ElementScanner14() {}
  protected ElementScanner14(R fallback) { super(fallback); }

  private List<? extends Element> withParameters(Parameterizable owner, List<? extends Element> members) {
    List<? extends TypeParameterElement> params = owner.getTypeParameters();
    if (params.isEmpty()) return members;
    List<Element> ordered = new ArrayList<>(params);
    ordered.addAll(members);
    return ordered;
  }

  @Override public R visitType(TypeElement e, P p) {
    return scan(withParameters(e, e.getEnclosedElements()), p);
  }

  @Override public R visitExecutable(ExecutableElement e, P p) {
    return scan(withParameters(e, e.getParameters()), p);
  }

  @Override public R visitRecordComponent(RecordComponentElement e, P p) {
    return scan(e.getEnclosedElements(), p);
  }
}
