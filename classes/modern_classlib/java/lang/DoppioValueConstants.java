package java.lang;

import java.lang.constant.ClassDesc;
import java.lang.constant.ConstantDesc;
import java.lang.constant.ConstantDescs;
import java.lang.constant.DynamicConstantDesc;
import java.util.Optional;

/** Nominal descriptors for values that cannot be loaded directly from a constant pool. */
final class DoppioValueConstants {
  private DoppioValueConstants() {}

  static <E extends Enum<E>> Optional<Enum$EnumDesc<E>> describe(Enum<E> value) {
    // A constant with a class body has a different run-time class.
    Optional<ClassDesc> owner = DoppioClass.describeConstable(value.getDeclaringClass());
    if (!owner.isPresent()) return Optional.empty();
    return Optional.of(Enum$EnumDesc.<E>of(owner.get(), value.name()));
  }

  static Optional<DynamicConstantDesc<Boolean>> describe(Boolean value) {
    return Optional.of(value ? ConstantDescs.TRUE : ConstantDescs.FALSE);
  }

  static Optional<DynamicConstantDesc<Byte>> describe(Byte value) {
    return narrow(value.intValue(), ConstantDescs.CD_byte);
  }

  static Optional<DynamicConstantDesc<Short>> describe(Short value) {
    return narrow(value.intValue(), ConstantDescs.CD_short);
  }

  static Optional<DynamicConstantDesc<Character>> describe(Character value) {
    return narrow(value.charValue(), ConstantDescs.CD_char);
  }

  private static <T> Optional<DynamicConstantDesc<T>> narrow(int value, ClassDesc type) {
    // Integer gains its ConstantDesc interface in the bootstrap projection.
    ConstantDesc argument = (ConstantDesc)(Object)Integer.valueOf(value);
    return Optional.of(DynamicConstantDesc.<T>ofNamed(ConstantDescs.BSM_EXPLICIT_CAST,
        ConstantDescs.DEFAULT_NAME, type, argument));
  }
}
