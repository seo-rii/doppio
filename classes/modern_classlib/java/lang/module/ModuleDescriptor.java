package java.lang.module;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.AccessFlag;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;

/** Immutable declaration data, separate from live readability and grants. */
public final class ModuleDescriptor implements Comparable<ModuleDescriptor> {
  public enum Modifier { OPEN, AUTOMATIC, SYNTHETIC, MANDATED }
  private final String name, main, rawVersion;
  private final Set<Modifier> modifiers;
  private final Set<Requires> requires;
  private final Set<Exports> exports;
  private final Set<Opens> opens;
  private final Set<Provides> provides;
  private final Set<String> uses, packages;

  private ModuleDescriptor(Builder b) {
    name = b.name;
    main = b.main;
    rawVersion = b.version;
    modifiers = b.modifiers;
    Set<Requires> dependencies = new LinkedHashSet<>(b.requires.values());
    if (!name.equals("java.base") && !b.requires.containsKey("java.base")) {
      dependencies.add(new Requires(Collections.singleton(Requires.Modifier.MANDATED), "java.base", null));
    }
    requires = Collections.unmodifiableSet(dependencies);
    exports = copy(b.exports.values());
    opens = copy(b.opens.values());
    provides = copy(b.provides.values());
    uses = copy(b.uses);
    packages = copy(b.packages);
  }

  private static <T> Set<T> copy(Collection<T> source) {
    Set<T> result = new LinkedHashSet<>();
    for (T value : source) result.add(Objects.requireNonNull(value));
    return Collections.unmodifiableSet(result);
  }

  private static int flags(Set<? extends Enum<?>> modifiers) {
    int mask = 0;
    for (Enum<?> modifier : modifiers) {
      switch (modifier.name()) {
        case "TRANSITIVE": case "OPEN": mask |= 0x20; break;
        case "STATIC": mask |= 0x40; break;
        case "SYNTHETIC": mask |= 0x1000; break;
        case "MANDATED": mask |= 0x8000; break;
      }
    }
    return mask;
  }

  private static int order(Set<? extends Enum<?>> values) {
    int bits = 0;
    for (Enum<?> value : values) bits |= 1 << value.ordinal();
    return bits;
  }

  private static <T extends Comparable<T>> int compare(T a, T b) {
    return a == null ? b == null ? 0 : -1 : b == null ? 1 : a.compareTo(b);
  }

  private static <T extends Comparable<T>> int compare(List<T> a, List<T> b) {
    for (int i = 0; i < Math.min(a.size(), b.size()); ++i) {
      int result = a.get(i).compareTo(b.get(i));
      if (result != 0) return result;
    }
    return Integer.compare(a.size(), b.size());
  }

  private static <T extends Comparable<T>> int compare(Set<T> a, Set<T> b) {
    if (a.equals(b)) return 0;
    List<T> left = new ArrayList<>(a), right = new ArrayList<>(b);
    Collections.sort(left);
    Collections.sort(right);
    return compare(left, right);
  }

  private static String prefix(Set<? extends Enum<?>> modifiers) {
    StringBuilder result = new StringBuilder();
    for (Enum<?> modifier : modifiers) result.append(modifier.name().toLowerCase(java.util.Locale.ROOT)).append(' ');
    return result.toString();
  }

  private static Optional<Version> parsed(String version) {
    if (version == null) return Optional.empty();
    try {
      return Optional.of(Version.parse(version));
    } catch (IllegalArgumentException invalid) {
      return Optional.empty();
    }
  }

  public String name() { return name; }
  public Set<Modifier> modifiers() { return modifiers; }
  public Set<AccessFlag> accessFlags() {
    return AccessFlag.maskToAccessFlags(flags(modifiers), AccessFlag.Location.MODULE);
  }
  public boolean isOpen() { return modifiers.contains(Modifier.OPEN); }
  public boolean isAutomatic() { return modifiers.contains(Modifier.AUTOMATIC); }
  public Set<Requires> requires() { return requires; }
  public Set<Exports> exports() { return exports; }
  public Set<Opens> opens() { return opens; }
  public Set<String> uses() { return uses; }
  public Set<Provides> provides() { return provides; }
  public Set<String> packages() { return packages; }
  public Optional<String> mainClass() { return Optional.ofNullable(main); }
  public Optional<Version> version() { return parsed(rawVersion); }
  public Optional<String> rawVersion() { return Optional.ofNullable(rawVersion); }
  public String toNameAndVersion() { return rawVersion == null ? name : name + "@" + rawVersion; }

  public int compareTo(ModuleDescriptor other) {
    int c = name.compareTo(other.name);
    if (c == 0) c = compare(version().orElse(null), other.version().orElse(null));
    if (c == 0 && !version().isPresent()) c = compare(rawVersion, other.rawVersion);
    if (c == 0) c = Integer.compare(order(modifiers), order(other.modifiers));
    if (c == 0) c = compare(requires, other.requires);
    if (c == 0) c = compare(packages, other.packages);
    if (c == 0) c = compare(exports, other.exports);
    if (c == 0) c = compare(opens, other.opens);
    if (c == 0) c = compare(uses, other.uses);
    if (c == 0) c = compare(provides, other.provides);
    return c != 0 ? c : compare(main, other.main);
  }

  public boolean equals(Object other) {
    return this == other || other instanceof ModuleDescriptor && compareTo((ModuleDescriptor) other) == 0;
  }

  public int hashCode() {
    return Objects.hash(name, modifiers, requires, packages, exports, opens, uses, provides, main);
  }

  public String toString() {
    StringBuilder result = new StringBuilder(isOpen() ? "open module { name: " : "module { name: ");
    result.append(toNameAndVersion());
    if (!requires.isEmpty()) result.append(", ").append(requires);
    if (!uses.isEmpty()) result.append(", uses: ").append(uses);
    if (!exports.isEmpty()) result.append(", exports: ").append(exports);
    if (!opens.isEmpty()) result.append(", opens: ").append(opens);
    if (!provides.isEmpty()) result.append(", provides: ").append(provides);
    return result.append(" }").toString();
  }

  public static final class Requires implements Comparable<Requires> {
    public enum Modifier { TRANSITIVE, STATIC, SYNTHETIC, MANDATED }
    private final Set<Modifier> modifiers;
    private final String name, version;

    Requires(Set<Modifier> modifiers, String name, String version) {
      this.modifiers = copy(modifiers);
      this.name = checked(name, false);
      this.version = version;
    }

    public Set<Modifier> modifiers() { return modifiers; }
    public Set<AccessFlag> accessFlags() {
      return AccessFlag.maskToAccessFlags(flags(modifiers), AccessFlag.Location.MODULE_REQUIRES);
    }
    public String name() { return name; }
    public Optional<Version> compiledVersion() { return parsed(version); }
    public Optional<String> rawCompiledVersion() { return Optional.ofNullable(version); }
    public int compareTo(Requires other) {
      int c = name.compareTo(other.name);
      if (c == 0) c = Integer.compare(order(modifiers), order(other.modifiers));
      if (c == 0) c = compare(compiledVersion().orElse(null), other.compiledVersion().orElse(null));
      return c == 0 && !compiledVersion().isPresent() ? compare(version, other.version) : c;
    }
    public boolean equals(Object other) { return other instanceof Requires && compareTo((Requires) other) == 0; }
    public int hashCode() { return Objects.hash(modifiers, name); }
    public String toString() { return prefix(modifiers) + name + (version == null ? "" : " (@" + version + ")"); }
  }

  public static final class Exports implements Comparable<Exports> {
    public enum Modifier { SYNTHETIC, MANDATED }
    private final Set<Modifier> modifiers;
    private final String source;
    private final Set<String> targets;

    private Exports(Set<Modifier> modifiers, String source, Set<String> targets) {
      this.modifiers = copy(modifiers);
      this.source = checked(source, false);
      for (String target : targets) checked(target, false);
      this.targets = copy(targets);
    }

    public Set<Modifier> modifiers() { return modifiers; }
    public Set<AccessFlag> accessFlags() {
      return AccessFlag.maskToAccessFlags(flags(modifiers), AccessFlag.Location.MODULE_EXPORTS);
    }
    public String source() { return source; }
    public Set<String> targets() { return targets; }
    public boolean isQualified() { return !targets.isEmpty(); }
    public int compareTo(Exports other) {
      int c = source.compareTo(other.source);
      if (c == 0) c = Integer.compare(order(modifiers), order(other.modifiers));
      return c != 0 ? c : compare(targets, other.targets);
    }
    public boolean equals(Object other) { return other instanceof Exports && compareTo((Exports) other) == 0; }
    public int hashCode() { return Objects.hash(modifiers, source, targets); }
    public String toString() { return prefix(modifiers) + source + (isQualified() ? " to " + targets : ""); }
  }

  public static final class Opens implements Comparable<Opens> {
    public enum Modifier { SYNTHETIC, MANDATED }
    private final Set<Modifier> modifiers;
    private final String source;
    private final Set<String> targets;

    private Opens(Set<Modifier> modifiers, String source, Set<String> targets) {
      this.modifiers = copy(modifiers);
      this.source = checked(source, false);
      for (String target : targets) checked(target, false);
      this.targets = copy(targets);
    }

    public Set<Modifier> modifiers() { return modifiers; }
    public Set<AccessFlag> accessFlags() {
      return AccessFlag.maskToAccessFlags(flags(modifiers), AccessFlag.Location.MODULE_OPENS);
    }
    public String source() { return source; }
    public Set<String> targets() { return targets; }
    public boolean isQualified() { return !targets.isEmpty(); }
    public int compareTo(Opens other) {
      int c = source.compareTo(other.source);
      if (c == 0) c = Integer.compare(order(modifiers), order(other.modifiers));
      return c != 0 ? c : compare(targets, other.targets);
    }
    public boolean equals(Object other) { return other instanceof Opens && compareTo((Opens) other) == 0; }
    public int hashCode() { return Objects.hash(modifiers, source, targets); }
    public String toString() { return prefix(modifiers) + source + (isQualified() ? " to " + targets : ""); }
  }

  public static final class Provides implements Comparable<Provides> {
    private final String service;
    private final List<String> providers;

    private Provides(String service, List<String> providers) {
      this.service = checked(service, true);
      if (providers.isEmpty()) throw new IllegalArgumentException("Empty provider list");
      for (String provider : providers) checked(provider, true);
      this.providers = Collections.unmodifiableList(new ArrayList<>(providers));
    }

    public String service() { return service; }
    public List<String> providers() { return providers; }
    public int compareTo(Provides other) {
      int c = service.compareTo(other.service);
      return c != 0 ? c : compare(providers, other.providers);
    }
    public boolean equals(Object other) { return other instanceof Provides && compareTo((Provides) other) == 0; }
    public int hashCode() { return Objects.hash(service, providers); }
    public String toString() { return service + " with " + providers; }
  }

  /** Module versions use alternating number and text tokens. The first
   * suffix denotes a pre-release, and a further '+' introduces build data. */
  public static final class Version implements Comparable<Version> {
    private final String value;
    private final List<Object> sequence = new ArrayList<>(), pre = new ArrayList<>(), build = new ArrayList<>();

    private static boolean digit(char c) { return c >= '0' && c <= '9'; }

    private Version(String value) {
      if (value == null || value.isEmpty() || !digit(value.charAt(0))) {
        throw new IllegalArgumentException("Invalid module version: " + value);
      }
      this.value = value;
      List<Object> part = sequence;
      int pos = 0;
      while (pos < value.length()) {
        int start = pos;
        char c = value.charAt(pos++);
        if (c == '.') continue;
        if (c == '-' || c == '+') {
          if (part == sequence) part = pre;
          else if (part == pre && c == '+') part = build;
          if (pos == value.length()) throw new IllegalArgumentException(value);
          continue;
        }
        if (digit(c)) {
          int n = c - '0';
          while (pos < value.length() && digit(value.charAt(pos))) n = n * 10 + value.charAt(pos++) - '0';
          part.add(n);
        } else {
          while (pos < value.length()) {
            char next = value.charAt(pos);
            if (digit(next) || next == '.' || next == '-' || next == '+') break;
            pos++;
          }
          part.add(value.substring(start, pos));
        }
      }
    }

    public static Version parse(String value) { return new Version(value); }

    private static int tokens(List<Object> left, List<Object> right) {
      int common = Math.min(left.size(), right.size());
      for (int i = 0; i < common; i++) {
        Object a = left.get(i), b = right.get(i);
        if (a.equals(b)) continue;
        return a instanceof Integer && b instanceof Integer ? (Integer) a - (Integer) b :
          a.toString().compareTo(b.toString());
      }
      List<Object> rest = left.size() > right.size() ? left : right;
      for (int i = common; i < rest.size(); i++) {
        if (!Integer.valueOf(0).equals(rest.get(i))) return left.size() - right.size();
      }
      return 0;
    }

    public int compareTo(Version other) {
      int c = tokens(sequence, other.sequence);
      if (c != 0) return c;
      if (pre.isEmpty() != other.pre.isEmpty()) return pre.isEmpty() ? 1 : -1;
      c = tokens(pre, other.pre);
      return c != 0 ? c : tokens(build, other.build);
    }
    public boolean equals(Object other) { return other instanceof Version && compareTo((Version) other) == 0; }
    public int hashCode() { return value.hashCode(); }
    public String toString() { return value; }
  }

  private static final Set<String> KEYWORDS = new LinkedHashSet<>(Arrays.asList((
      "abstract assert boolean break byte case catch char class const continue default do double else enum " +
      "extends final finally float for goto if implements import instanceof int interface long native new " +
      "package private protected public return short static strictfp super switch synchronized this throw throws " +
      "transient try void volatile while _ true false null").split(" ")));

  private static String checked(String name, boolean requirePackage) {
    if (name == null || (requirePackage && name.indexOf('.') < 1)) throw new IllegalArgumentException(name);
    int start = 0;
    while (true) {
      int end = name.indexOf('.', start);
      if (end < 0) end = name.length();
      if (start == end || KEYWORDS.contains(name.substring(start, end))) throw new IllegalArgumentException(name);
      for (int i = start; i < end;) {
        int cp = name.codePointAt(i);
        if (!(i == start ? Character.isJavaIdentifierStart(cp) : Character.isJavaIdentifierPart(cp))) {
          throw new IllegalArgumentException(name);
        }
        i += Character.charCount(cp);
      }
      if (end == name.length()) return name;
      start = end + 1;
    }
  }

  public static Builder newModule(String name, Set<Modifier> modifiers) { return new Builder(name, modifiers); }
  public static Builder newModule(String name) { return new Builder(name, Collections.emptySet()); }
  public static Builder newOpenModule(String name) { return new Builder(name, Collections.singleton(Modifier.OPEN)); }
  public static Builder newAutomaticModule(String name) {
    return new Builder(name, Collections.singleton(Modifier.AUTOMATIC));
  }

  public static final class Builder {
    private final String name;
    private final Set<Modifier> modifiers;
    private final Map<String, Requires> requires = new LinkedHashMap<>();
    private final Map<String, Exports> exports = new LinkedHashMap<>();
    private final Map<String, Opens> opens = new LinkedHashMap<>();
    private final Map<String, Provides> provides = new LinkedHashMap<>();
    private final Set<String> uses = new LinkedHashSet<>(), packages = new LinkedHashSet<>();
    private String version, main;

    private Builder(String name, Set<Modifier> modifiers) {
      this.name = checked(name, false);
      this.modifiers = copy(modifiers);
      if (modifiers.contains(Modifier.AUTOMATIC) && modifiers.size() != 1) {
        throw new IllegalArgumentException("AUTOMATIC cannot be combined with other modifiers");
      }
    }

    private void explicit() {
      if (modifiers.contains(Modifier.AUTOMATIC)) throw new IllegalStateException("Automatic module");
    }

    private static <T> void add(Map<String, T> table, String key, T entry) {
      if (table.containsKey(key)) throw new IllegalStateException("Already declared: " + key);
      table.put(key, entry);
    }

    public Builder requires(Requires entry) {
      explicit();
      if (name.equals(entry.name)) throw new IllegalArgumentException("Dependence on self");
      add(requires, entry.name, entry);
      return this;
    }
    public Builder requires(Set<Requires.Modifier> modifiers, String name, Version version) {
      return requires(new Requires(modifiers, name, Objects.requireNonNull(version).toString()));
    }
    public Builder requires(Set<Requires.Modifier> modifiers, String name) {
      return requires(new Requires(modifiers, name, null));
    }
    public Builder requires(String name) { return requires(Collections.emptySet(), name); }

    public Builder exports(Exports entry) {
      explicit();
      add(exports, entry.source, entry);
      packages.add(entry.source);
      return this;
    }
    public Builder exports(Set<Exports.Modifier> modifiers, String source, Set<String> targets) {
      if (targets.isEmpty()) throw new IllegalArgumentException("Empty target set");
      return exports(new Exports(modifiers, source, targets));
    }
    public Builder exports(Set<Exports.Modifier> modifiers, String source) {
      return exports(new Exports(modifiers, source, Collections.emptySet()));
    }
    public Builder exports(String source, Set<String> targets) {
      return exports(Collections.emptySet(), source, targets);
    }
    public Builder exports(String source) { return exports(Collections.emptySet(), source); }

    public Builder opens(Opens entry) {
      explicit();
      if (modifiers.contains(Modifier.OPEN)) throw new IllegalStateException("Open module");
      add(opens, entry.source, entry);
      packages.add(entry.source);
      return this;
    }
    public Builder opens(Set<Opens.Modifier> modifiers, String source, Set<String> targets) {
      if (targets.isEmpty()) throw new IllegalArgumentException("Empty target set");
      return opens(new Opens(modifiers, source, targets));
    }
    public Builder opens(Set<Opens.Modifier> modifiers, String source) {
      return opens(new Opens(modifiers, source, Collections.emptySet()));
    }
    public Builder opens(String source, Set<String> targets) {
      return opens(Collections.emptySet(), source, targets);
    }
    public Builder opens(String source) { return opens(Collections.emptySet(), source); }

    public Builder uses(String service) {
      explicit();
      if (!uses.add(checked(service, true))) throw new IllegalStateException("Already uses " + service);
      return this;
    }
    public Builder provides(Provides entry) {
      add(provides, entry.service, entry);
      for (String provider : entry.providers) packages.add(provider.substring(0, provider.lastIndexOf('.')));
      return this;
    }
    public Builder provides(String service, List<String> providers) {
      return provides(new Provides(service, providers));
    }
    public Builder packages(Set<String> names) {
      for (String pkg : names) checked(pkg, false);
      packages.addAll(names);
      return this;
    }
    public Builder version(Version version) {
      this.version = Objects.requireNonNull(version).toString();
      return this;
    }
    public Builder version(String version) { return version(Version.parse(version)); }
    public Builder mainClass(String main) {
      this.main = checked(main, true);
      packages.add(main.substring(0, main.lastIndexOf('.')));
      return this;
    }
    public ModuleDescriptor build() { return new ModuleDescriptor(this); }

    // Binary descriptors can carry version strings that are not parseable
    // by the public Version API. Keep them available through rawVersion.
    void rawVersion(String text) { version = text; }
    void checkedPackages(Set<String> names) {
      if (!names.containsAll(packages)) throw new InvalidModuleDescriptorException("Incomplete package list");
      packages(names);
    }
  }

  public static ModuleDescriptor read(InputStream input) throws IOException {
    return DoppioModuleReader.read(Objects.requireNonNull(input), null);
  }

  public static ModuleDescriptor read(InputStream input, Supplier<Set<String>> packages) throws IOException {
    return DoppioModuleReader.read(Objects.requireNonNull(input), Objects.requireNonNull(packages));
  }

  public static ModuleDescriptor read(ByteBuffer input) {
    return DoppioModuleReader.read(Objects.requireNonNull(input), null);
  }

  public static ModuleDescriptor read(ByteBuffer input, Supplier<Set<String>> packages) {
    return DoppioModuleReader.read(Objects.requireNonNull(input), Objects.requireNonNull(packages));
  }

  // Explicit modules use the exact bytes accepted during resolution. Only
  // automatic JARs and the retained java.base image lack a module-info.
  private static ModuleDescriptor runtime(byte[] bytes, String name, String version, String main,
                                          String[] packages, String[][] provided) {
    final Set<String> all = new LinkedHashSet<>(Arrays.asList(packages));
    if (bytes != null) {
      return read(ByteBuffer.wrap(bytes), new Supplier<Set<String>>() {
        public Set<String> get() { return all; }
      });
    }
    Builder builder = name.equals("java.base") ? newModule(name) : newAutomaticModule(name);
    if (name.equals("java.base")) {
      for (String pkg : all) {
        if (pkg.startsWith("java.") || pkg.startsWith("javax.")) builder.exports(pkg);
      }
    }
    builder.packages(all);
    builder.rawVersion(version);
    if (main != null) builder.mainClass(main);
    for (String[] row : provided) builder.provides(row[0], Arrays.asList(row).subList(1, row.length));
    return builder.build();
  }
}
