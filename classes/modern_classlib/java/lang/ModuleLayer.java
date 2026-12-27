package java.lang;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** Boot layer backed by the VM's resolved explicit module graph. */
public final class ModuleLayer {
  private static final ModuleLayer BOOT = new ModuleLayer();
  private ModuleLayer() {}
  private static native Module[] namedModules();

  public static ModuleLayer boot() { return BOOT; }

  public Set<Module> modules() {
    return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(namedModules())));
  }

  public Optional<Module> findModule(String name) {
    Objects.requireNonNull(name);
    for (Module module : namedModules()) {
      if (name.equals(module.getName())) return Optional.of(module);
    }
    return Optional.empty();
  }

  public ClassLoader findLoader(String name) {
    Optional<Module> module = findModule(name);
    if (!module.isPresent()) throw new IllegalArgumentException(name);
    return module.get().getClassLoader();
  }
}
