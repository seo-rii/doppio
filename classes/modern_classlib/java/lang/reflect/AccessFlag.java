package java.lang.reflect;

import java.util.Collections;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Set;

/** Class-file flag locations, including version-specific changes. */
public enum AccessFlag {
  PUBLIC(1, true, Location.CLASS, Location.FIELD, Location.METHOD, Location.INNER_CLASS),
  PRIVATE(2, true, Location.FIELD, Location.METHOD, Location.INNER_CLASS),
  PROTECTED(4, true, Location.FIELD, Location.METHOD, Location.INNER_CLASS),
  STATIC(8, true, Location.FIELD, Location.METHOD, Location.INNER_CLASS),
  FINAL(16, true, Location.CLASS, Location.FIELD, Location.METHOD, Location.INNER_CLASS, Location.METHOD_PARAMETER),
  SUPER(32, false, Location.CLASS), OPEN(32, false, Location.MODULE),
  TRANSITIVE(32, false, Location.MODULE_REQUIRES), SYNCHRONIZED(32, true, Location.METHOD),
  STATIC_PHASE(64, false, Location.MODULE_REQUIRES), VOLATILE(64, true, Location.FIELD), BRIDGE(64, false, Location.METHOD),
  TRANSIENT(128, true, Location.FIELD), VARARGS(128, false, Location.METHOD), NATIVE(256, true, Location.METHOD),
  INTERFACE(512, false, Location.CLASS, Location.INNER_CLASS),
  ABSTRACT(1024, true, Location.CLASS, Location.METHOD, Location.INNER_CLASS), STRICT(2048, true),
  SYNTHETIC(4096, false, Location.CLASS, Location.FIELD, Location.METHOD, Location.INNER_CLASS,
    Location.METHOD_PARAMETER, Location.MODULE, Location.MODULE_REQUIRES, Location.MODULE_EXPORTS, Location.MODULE_OPENS),
  ANNOTATION(8192, false, Location.CLASS, Location.INNER_CLASS),
  ENUM(16384, false, Location.CLASS, Location.FIELD, Location.INNER_CLASS),
  MANDATED(32768, false, Location.METHOD_PARAMETER, Location.MODULE, Location.MODULE_REQUIRES, Location.MODULE_EXPORTS, Location.MODULE_OPENS),
  MODULE(32768, false, Location.CLASS);
  public enum Location {
    CLASS, FIELD, METHOD, INNER_CLASS, METHOD_PARAMETER, MODULE, MODULE_REQUIRES, MODULE_EXPORTS, MODULE_OPENS;
    public int flagsMask() {
      return flagsMask(ClassFileFormatVersion.latest());
    }
    public int flagsMask(ClassFileFormatVersion version) {
      int result = 0;
      for (AccessFlag flag : AccessFlag.values()) if (flag.locations(version).contains(this)) result |= flag.mask();
      return result;
    }
    public Set<AccessFlag> flags() { return flags(ClassFileFormatVersion.latest()); }
    public Set<AccessFlag> flags(ClassFileFormatVersion version) {
      return AccessFlag.maskToAccessFlags(flagsMask(version), this, version);
    }
  }
  private final int mask;
  private final boolean modifier;
  private final Set<Location> locations;
  AccessFlag(int mask, boolean modifier, Location... locations) {
    this.mask = mask; this.modifier = modifier;
    EnumSet<Location> set = EnumSet.noneOf(Location.class);
    Collections.addAll(set, locations);
    this.locations = Collections.unmodifiableSet(set);
  }
  public int mask() { return mask; }
  public boolean sourceModifier() { return modifier; }
  public Set<Location> locations() { return locations; }
  public Set<Location> locations(ClassFileFormatVersion version) {
    int release = version.ordinal();
    if (this == STRICT) {
      return release >= 2 && release < 17 ? Collections.singleton(Location.METHOD) : Collections.emptySet();
    }
    if (release >= 9) return locations;
    switch (this) {
      case MODULE:
      case TRANSITIVE:
      case OPEN:
      case STATIC_PHASE:
        return Collections.emptySet();
      case MANDATED:
        return release == 8 ? Collections.singleton(Location.METHOD_PARAMETER) : Collections.emptySet();
      case SYNTHETIC:
        if (ClassFileFormatVersion.latest() == ClassFileFormatVersion.RELEASE_21 && release < 7) {
          return Collections.emptySet();
        }
        // fall through
      case ENUM:
      case ANNOTATION:
      case BRIDGE:
      case VARARGS:
        if (release < 5) return Collections.emptySet();
        break;
      default:
        break;
    }
    EnumSet<Location> allowed = EnumSet.copyOf(locations);
    allowed.removeAll(EnumSet.range(Location.MODULE, Location.MODULE_OPENS));
    if (release < 8) allowed.remove(Location.METHOD_PARAMETER);
    if (release == 0) allowed.remove(Location.INNER_CLASS);
    return Collections.unmodifiableSet(allowed);
  }

  public static Set<AccessFlag> maskToAccessFlags(int mask, Location location) {
    // JDK 21 accepts ACC_STRICT in this legacy overload even though its
    // locations() excludes methods for formats newer than Java 16.
    if (location == Location.METHOD && ClassFileFormatVersion.latest() == ClassFileFormatVersion.RELEASE_21) {
      return maskToAccessFlags(mask, location, ClassFileFormatVersion.RELEASE_16);
    }
    return maskToAccessFlags(mask, location, ClassFileFormatVersion.latest());
  }

  public static Set<AccessFlag> maskToAccessFlags(int mask, Location location, ClassFileFormatVersion version) {
    Objects.requireNonNull(location);
    Objects.requireNonNull(version);
    EnumSet<AccessFlag> flags = EnumSet.noneOf(AccessFlag.class);
    for (AccessFlag flag : values()) {
      if ((mask & flag.mask()) != 0 && flag.locations(version).contains(location)) {
        flags.add(flag);
        mask &= ~flag.mask();
      }
    }
    if (mask != 0) throw new IllegalArgumentException("Unknown access flag for location");
    return Collections.unmodifiableSet(flags);
  }
}
