package host.app;

import java.io.IOException;
import java.lang.module.Configuration;
import java.lang.module.ModuleDescriptor;
import java.lang.module.ModuleFinder;
import java.lang.module.ModuleReader;
import java.lang.module.ModuleReference;
import java.lang.module.ResolutionException;
import java.lang.module.ResolvedModule;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static java.lang.module.ModuleDescriptor.Requires.Modifier.STATIC;
import static java.lang.module.ModuleDescriptor.Requires.Modifier.TRANSITIVE;

/** Resolution must consult metadata alone. These references deliberately
 * cannot produce classes, and resolving the graph must never open them. */
final class Resolution implements ModuleFinder {
  private final Map<String, ModuleReference> entries = new LinkedHashMap<>();

  private Resolution(ModuleDescriptor... descriptors) {
    for (ModuleDescriptor descriptor : descriptors) {
      entries.put(descriptor.name(), new ModuleReference(descriptor, null) {
        public ModuleReader open() throws IOException {
          throw new IOException("No class files for " + descriptor.name());
        }
      });
    }
  }

  public Optional<ModuleReference> find(String name) { return Optional.ofNullable(entries.get(name)); }
  public Set<ModuleReference> findAll() { return Set.copyOf(entries.values()); }

  private static void reject(Configuration parent, ModuleDescriptor... descriptors) {
    try {
      parent.resolve(new Resolution(descriptors), ModuleFinder.of(), List.of("client"));
      throw new AssertionError("Inconsistent graph was accepted");
    } catch (ResolutionException expected) {}
  }

  static void verify(Configuration parent) {
    reject(parent, ModuleDescriptor.newModule("client").requires("dep").build(),
        ModuleDescriptor.newModule("dep").requires("client").build());
    reject(parent, ModuleDescriptor.newModule("client").requires("first").requires("second").build(),
        ModuleDescriptor.newModule("first").exports("dup").build(),
        ModuleDescriptor.newModule("second").exports("dup", Set.of("client")).build());

    ModuleFinder finder = new Resolution(
        ModuleDescriptor.newModule("client").requires("middle").build(),
        ModuleDescriptor.newModule("middle").requires(Set.of(STATIC, TRANSITIVE), "optional").build(),
        ModuleDescriptor.newModule("optional").exports("payload").build());
    Configuration only = parent.resolve(finder, ModuleFinder.of(), List.of("client"));
    if (only.findModule("optional").isPresent()) throw new AssertionError("Static dependency pulled in");
    Configuration full = parent.resolve(finder, ModuleFinder.of(), List.of("optional", "client"));
    ResolvedModule client = full.findModule("client").get();
    if (!client.reads().contains(full.findModule("optional").get())) throw new AssertionError("Lost transitive edge");
    if (client.equals(only.findModule("client").get())) throw new AssertionError("Lost configuration identity");
  }
}
