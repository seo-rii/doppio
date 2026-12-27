package java.lang.module;

import java.util.Collections;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.Arrays;

/** Read-only view of the module metadata loaded by the VM. */
public final class ModuleDescriptor {
  private String name, main, version;
  private String[] packages, uses;
  private boolean open, automatic;
  private ModuleDescriptor() {}

  public String name() { return name; }
  public boolean isOpen() { return open; }
  public boolean isAutomatic() { return automatic; }
  public Optional<String> mainClass() { return Optional.ofNullable(main); }
  public Optional<String> rawVersion() { return Optional.ofNullable(version); }
  public Set<String> packages() { return asSet(packages); }
  public Set<String> uses() { return asSet(uses); }

  private static Set<String> asSet(String[] values) {
    return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(values)));
  }
}
