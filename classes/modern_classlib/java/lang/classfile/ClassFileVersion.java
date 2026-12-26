package java.lang.classfile;

import jdk.internal.doppio.classfile.DoppioClassReader;
public sealed interface ClassFileVersion extends ClassElement permits DoppioClassReader.VersionValue {
  int majorVersion();
  int minorVersion();
  static ClassFileVersion of(int major, int minor) { return DoppioClassReader.version(major, minor); }
}
