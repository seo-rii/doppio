package javax.lang.model.util;

import javax.annotation.processing.SupportedSourceVersion;
import javax.lang.model.SourceVersion;
import javax.lang.model.type.*;

@SupportedSourceVersion(SourceVersion.RELEASE_6)
public class TypeKindVisitor6<R, P> extends SimpleTypeVisitor6<R, P> {
  @Deprecated(since = "9")
  protected TypeKindVisitor6() {}
  @Deprecated(since = "9")
  protected TypeKindVisitor6(R fallback) { super(fallback); }

  @Override public R visitPrimitive(PrimitiveType e, P p) {
    switch (e.getKind()) {
      case BOOLEAN: return visitPrimitiveAsBoolean(e, p);
      case BYTE: return visitPrimitiveAsByte(e, p);
      case SHORT: return visitPrimitiveAsShort(e, p);
      case INT: return visitPrimitiveAsInt(e, p);
      case LONG: return visitPrimitiveAsLong(e, p);
      case CHAR: return visitPrimitiveAsChar(e, p);
      case FLOAT: return visitPrimitiveAsFloat(e, p);
      case DOUBLE: return visitPrimitiveAsDouble(e, p);
      default: throw new AssertionError(e.getKind());
    }
  }

  public R visitPrimitiveAsBoolean(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsByte(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsShort(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsInt(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsLong(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsChar(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsFloat(PrimitiveType e, P p) { return defaultAction(e, p); }
  public R visitPrimitiveAsDouble(PrimitiveType e, P p) { return defaultAction(e, p); }

  @Override public R visitNoType(NoType e, P p) {
    switch (e.getKind()) {
      case VOID: return visitNoTypeAsVoid(e, p);
      case PACKAGE: return visitNoTypeAsPackage(e, p);
      case MODULE: return visitNoTypeAsModule(e, p);
      case NONE: return visitNoTypeAsNone(e, p);
      default: throw new AssertionError(e.getKind());
    }
  }

  public R visitNoTypeAsVoid(NoType e, P p) { return defaultAction(e, p); }
  public R visitNoTypeAsPackage(NoType e, P p) { return defaultAction(e, p); }
  public R visitNoTypeAsModule(NoType e, P p) { return visitUnknown(e, p); }
  public R visitNoTypeAsNone(NoType e, P p) { return defaultAction(e, p); }
}
