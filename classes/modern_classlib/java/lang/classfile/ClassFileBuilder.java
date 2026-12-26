package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioStatefulTransforms;
import java.lang.classfile.constantpool.ConstantPoolBuilder;
import java.util.Objects;
import java.util.function.Consumer;

public sealed interface ClassFileBuilder<E extends ClassFileElement, B extends ClassFileBuilder<E, B>> extends Consumer<E> permits
    ClassBuilder, CodeBuilder, FieldBuilder, MethodBuilder {
  B with(E element);
  ConstantPoolBuilder constantPool();
  default void accept(E element) { with(Objects.requireNonNull(element)); }
  @SuppressWarnings("unchecked")
  default B transform(CompoundElement<E> model, ClassFileTransform<?, E, B> transform) {
    Objects.requireNonNull(model);
    Objects.requireNonNull(transform);
    B self = (B) this;
    DoppioStatefulTransforms.Resolved<E> resolved = DoppioStatefulTransforms.resolve(transform, self);
    resolved.start.run();
    model.forEach(resolved.consumer);
    resolved.end.run();
    return self;
  }
}
