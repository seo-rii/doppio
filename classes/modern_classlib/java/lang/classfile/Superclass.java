package java.lang.classfile;

import java.lang.classfile.constantpool.ClassEntry;
import java.util.Objects;

public sealed interface Superclass extends ClassElement permits DoppioSuperclassValue {
  ClassEntry superclassEntry();
  static Superclass of(ClassEntry entry) {
    Objects.requireNonNull(entry);
    return new DoppioSuperclassValue(entry);
  }
}

final class DoppioSuperclassValue implements java.lang.classfile.Superclass {
  private final ClassEntry entry;
  DoppioSuperclassValue(ClassEntry entry) { this.entry = entry; }
 public ClassEntry superclassEntry() { return entry; }
}
