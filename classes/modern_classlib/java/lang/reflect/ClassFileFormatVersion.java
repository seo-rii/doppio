package java.lang.reflect;

import java.lang.Runtime$Version;

/** Class-file releases from the original 45.x formats through Java 25. */
public enum ClassFileFormatVersion {
  RELEASE_0, RELEASE_1, RELEASE_2, RELEASE_3, RELEASE_4, RELEASE_5,
  RELEASE_6, RELEASE_7, RELEASE_8, RELEASE_9, RELEASE_10, RELEASE_11,
  RELEASE_12, RELEASE_13, RELEASE_14, RELEASE_15, RELEASE_16, RELEASE_17,
  RELEASE_18, RELEASE_19, RELEASE_20, RELEASE_21, RELEASE_22, RELEASE_23,
  RELEASE_24, RELEASE_25;

  private static final ClassFileFormatVersion[] RELEASES = values();
  private static final ClassFileFormatVersion LATEST =
      "21".equals(System.getProperty("doppio.java.release")) ? RELEASE_21 : RELEASE_25;

  public static ClassFileFormatVersion latest() {
    return LATEST;
  }

  public int major() {
    return ordinal() == 0 ? 45 : ordinal() + 44;
  }

  public static ClassFileFormatVersion valueOf(Runtime$Version version) {
    int release = version.major();
    if (release > latest().ordinal()) throw new IllegalArgumentException("Unknown release " + release);
    return RELEASES[release];
  }

  public Runtime$Version runtimeVersion() {
    return ordinal() < 6 ? null : Runtime$Version.parse(Integer.toString(ordinal()));
  }

  public static ClassFileFormatVersion fromMajor(int major) {
    // The major version alone cannot distinguish 45.0 from 45.3.
    if (major < 45 || major > latest().major()) {
      throw new IllegalArgumentException("Out of range major class file version " + major);
    }
    return RELEASES[major - 44];
  }
}
