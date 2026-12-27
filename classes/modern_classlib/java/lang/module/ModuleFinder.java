package java.lang.module;

import java.nio.file.Path;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

public interface ModuleFinder {
  Optional<ModuleReference> find(String name);
  Set<ModuleReference> findAll();

  static ModuleFinder ofSystem() {
    Configuration boot = ModuleLayer.boot().configuration();
    return DoppioModulePath.single(boot.findModule("java.base").get().reference());
  }

  static ModuleFinder of(Path... entries) {
    Path[] paths = entries.clone();
    for (Path path : paths) Objects.requireNonNull(path);
    return DoppioModulePath.paths(paths);
  }

  static ModuleFinder compose(ModuleFinder... finders) {
    ModuleFinder[] chain = finders.clone();
    for (ModuleFinder finder : chain) Objects.requireNonNull(finder);
    return DoppioModulePath.compose(chain);
  }
}
