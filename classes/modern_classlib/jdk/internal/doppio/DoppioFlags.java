package jdk.internal.doppio;

import java.lang.reflect.*;
import java.lang.reflect.AccessFlag.Location;
import java.util.Set;

/** A flag bit can mean different things on a field, a method or a class. */
public final class DoppioFlags {
  private DoppioFlags() {}

  private static native int rawFlags(Class<?> owner);
  private static native int major(Class<?> owner);

  private static Set<AccessFlag> parse(Class<?> owner, int bits, Location location) {
    if (ClassFileFormatVersion.latest() == ClassFileFormatVersion.RELEASE_21)
      return AccessFlag.maskToAccessFlags(bits, location);
    int version = major(owner);
    ClassFileFormatVersion format = version == 0 ? ClassFileFormatVersion.latest()
        : ClassFileFormatVersion.fromMajor(version);
    return AccessFlag.maskToAccessFlags(bits, location, format);
  }

  public static Set<AccessFlag> accessFlags(Class<?> owner) {
    if (owner.isArray() || owner.isMemberClass() || owner.isLocalClass() || owner.isAnonymousClass())
      return parse(owner, owner.getModifiers(), Location.INNER_CLASS);
    return parse(owner, rawFlags(owner), Location.CLASS);
  }

  public static Set<AccessFlag> accessFlags(Field field) {
    return parse(field.getDeclaringClass(), field.getModifiers(), Location.FIELD);
  }

  public static Set<AccessFlag> accessFlags(Executable member) {
    return parse(member.getDeclaringClass(), member.getModifiers(), Location.METHOD);
  }

  public static Set<AccessFlag> accessFlags(Parameter parameter) {
    return parse(parameter.getDeclaringExecutable().getDeclaringClass(),
        parameter.getModifiers(), Location.METHOD_PARAMETER);
  }

  public static Set<AccessFlag> accessFlags(Member member) {
    throw new UnsupportedOperationException();
  }
}
