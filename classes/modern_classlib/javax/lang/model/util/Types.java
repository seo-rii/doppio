package javax.lang.model.util;

import java.util.List;
import javax.lang.model.element.Element;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.*;

public interface Types {
  Element asElement(TypeMirror t);
  boolean isSameType(TypeMirror left, TypeMirror right);
  boolean isSubtype(TypeMirror type, TypeMirror target);
  boolean isAssignable(TypeMirror type, TypeMirror target);
  boolean contains(TypeMirror enclosing, TypeMirror contained);
  boolean isSubsignature(ExecutableType method, ExecutableType other);
  List<? extends TypeMirror> directSupertypes(TypeMirror t);
  TypeMirror erasure(TypeMirror t);
  TypeElement boxedClass(PrimitiveType primitive);
  PrimitiveType unboxedType(TypeMirror boxed);
  TypeMirror capture(TypeMirror t);
  PrimitiveType getPrimitiveType(TypeKind kind);
  NullType getNullType();
  NoType getNoType(TypeKind kind);
  ArrayType getArrayType(TypeMirror component);
  WildcardType getWildcardType(TypeMirror upper, TypeMirror lower);
  DeclaredType getDeclaredType(TypeElement type, TypeMirror... arguments);
  DeclaredType getDeclaredType(DeclaredType containing, TypeElement type, TypeMirror... arguments);
  TypeMirror asMemberOf(DeclaredType containing, Element member);
  default <T extends TypeMirror> T stripAnnotations(T t) { throw new UnsupportedOperationException(); }
}
