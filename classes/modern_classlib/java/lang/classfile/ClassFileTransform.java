package java.lang.classfile;

public sealed interface ClassFileTransform<C extends ClassFileTransform<C, E, B>,
    E extends ClassFileElement, B extends ClassFileBuilder<E, B>> permits
        ClassTransform, CodeTransform, FieldTransform, MethodTransform {
  void accept(B builder, E element);
  default void atStart(B builder) {}
  default void atEnd(B builder) {}
  C andThen(C next);
}
