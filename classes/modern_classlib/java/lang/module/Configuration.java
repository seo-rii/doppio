package java.lang.module;

import java.io.File;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** Immutable resolution results. Module identity includes its configuration.
 * Resolution keeps the before/parent/after search order for every edge. */
public final class Configuration {
  private static final Configuration EMPTY = new Configuration(Collections.emptyList(), Collections.emptyList());
  private final List<Configuration> parents;
  private final Map<String, ResolvedModule> selected = new LinkedHashMap<>();
  private final Map<ResolvedModule, Set<ResolvedModule>> graph = new LinkedHashMap<>();

  private Configuration(List<Configuration> parents, Collection<ModuleReference> references) {
    this.parents = Collections.unmodifiableList(new ArrayList<>(parents));
    for (ModuleReference reference : references) {
      ResolvedModule module = new ResolvedModule(this, reference);
      selected.put(module.name(), module);
      graph.put(module, new LinkedHashSet<>());
    }

    Set<ResolvedModule> visible = new LinkedHashSet<>();
    collect(visible);
    for (ResolvedModule source : selected.values()) {
      ModuleDescriptor descriptor = source.reference().descriptor();
      Set<ResolvedModule> reads = graph.get(source);
      if (descriptor.isAutomatic()) {
        reads.addAll(visible);
        reads.remove(source);
        continue;
      }
      for (ModuleDescriptor.Requires edge : descriptor.requires()) {
        Optional<ResolvedModule> target = findModule(edge.name());
        if (target.isPresent()) reads.add(target.get());
        else if (!edge.modifiers().contains(ModuleDescriptor.Requires.Modifier.STATIC)) {
          throw new FindException("Missing module " + edge.name());
        }
      }
    }
    for (ResolvedModule source : selected.values()) {
      Set<ResolvedModule> reads = graph.get(source);
      List<ResolvedModule> work = new ArrayList<>(reads);
      for (int i = 0; i < work.size(); ++i) {
        ResolvedModule dependency = work.get(i);
        ModuleDescriptor descriptor = dependency.reference().descriptor();
        for (ResolvedModule target : dependency.reads()) {
          if (source == target || reads.contains(target)) continue;
          boolean forward = descriptor.isAutomatic() && target.reference().descriptor().isAutomatic();
          for (ModuleDescriptor.Requires edge : descriptor.requires()) {
            if (edge.name().equals(target.name()) &&
                edge.modifiers().contains(ModuleDescriptor.Requires.Modifier.TRANSITIVE)) forward = true;
          }
          if (forward && reads.add(target)) work.add(target);
        }
      }
      checkPackages(source, reads);
    }
  }

  private static void checkPackages(ResolvedModule source, Set<ResolvedModule> reads) {
    String name = source.name();
    Set<String> names = new LinkedHashSet<>();
    Set<String> packages = new LinkedHashSet<>(source.reference().descriptor().packages());
    for (ResolvedModule target : reads) {
      if (!names.add(target.name())) throw new ResolutionException("Duplicate readable module " + target.name());
      ModuleDescriptor descriptor = target.reference().descriptor();
      Set<String> exposed = new LinkedHashSet<>();
      if (descriptor.isAutomatic()) exposed.addAll(descriptor.packages());
      for (ModuleDescriptor.Exports export : descriptor.exports()) {
        if (!export.isQualified() || export.targets().contains(name)) exposed.add(export.source());
      }
      for (String pkg : exposed) {
        if (!packages.add(pkg)) throw new ResolutionException("Split package " + pkg + " visible to " + name);
      }
    }
  }

  private void collect(Set<ResolvedModule> visible) {
    visible.addAll(modules());
    for (Configuration parent : parents) parent.collect(visible);
  }

  // Boot selection is already complete. Reconstruct only the read edges
  // from those exact descriptors, without reopening or resolving the path.
  private static Configuration runtime(Module[] modules, String[] paths) {
    List<ModuleReference> references = new ArrayList<>();
    for (int i = 0; i < modules.length; ++i) {
      File file = paths[i] == null ? null : new File(paths[i]);
      references.add(DoppioModulePath.reference(file, modules[i].getDescriptor()));
    }
    return new Configuration(Collections.singletonList(EMPTY), references);
  }

  public static Configuration empty() { return EMPTY; }
  public List<Configuration> parents() { return parents; }
  public Set<ResolvedModule> modules() { return Collections.unmodifiableSet(graph.keySet()); }
  Set<ResolvedModule> reads(ResolvedModule module) { return Collections.unmodifiableSet(graph.get(module)); }

  public Optional<ResolvedModule> findModule(String name) {
    Objects.requireNonNull(name);
    ResolvedModule module = selected.get(name);
    if (module != null) return Optional.of(module);
    for (Configuration parent : parents) {
      Optional<ResolvedModule> found = parent.findModule(name);
      if (found.isPresent()) return found;
    }
    return Optional.empty();
  }

  public Configuration resolve(ModuleFinder before, ModuleFinder after, Collection<String> roots) {
    return resolve(before, Collections.singletonList(this), after, roots);
  }

  public Configuration resolveAndBind(ModuleFinder before, ModuleFinder after, Collection<String> roots) {
    return resolveAndBind(before, Collections.singletonList(this), after, roots);
  }

  public static Configuration resolve(ModuleFinder before, List<Configuration> parents,
                                      ModuleFinder after, Collection<String> roots) {
    return new Resolver(before, parents, after).resolve(roots, false);
  }

  public static Configuration resolveAndBind(ModuleFinder before, List<Configuration> parents,
                                             ModuleFinder after, Collection<String> roots) {
    return new Resolver(before, parents, after).resolve(roots, true);
  }

  public String toString() { return String.join(", ", selected.keySet()); }

  private static final class Resolver {
    private final ModuleFinder before, after;
    private final List<Configuration> parents;
    private final Map<String, ModuleReference> chosen = new LinkedHashMap<>();
    private final Set<String> active = new LinkedHashSet<>();
    private boolean automatic;

    Resolver(ModuleFinder before, List<Configuration> parents, ModuleFinder after) {
      this.before = Objects.requireNonNull(before);
      this.after = Objects.requireNonNull(after);
      if (parents.isEmpty()) throw new IllegalArgumentException("Missing parent");
      this.parents = new ArrayList<>();
      for (Configuration parent : parents) this.parents.add(Objects.requireNonNull(parent));
    }

    private boolean inherited(String name) {
      for (Configuration parent : parents) if (parent.findModule(name).isPresent()) return true;
      return false;
    }

    private Set<ModuleReference> observable() {
      Set<ModuleReference> found = new LinkedHashSet<>(before.findAll());
      for (ModuleReference reference : after.findAll()) {
        String name = reference.descriptor().name();
        if (!before.find(name).isPresent() && !inherited(name)) found.add(reference);
      }
      return found;
    }

    private void visit(String name) {
      Objects.requireNonNull(name);
      if (chosen.containsKey(name)) return;
      Optional<ModuleReference> found = before.find(name);
      if (!found.isPresent()) {
        if (inherited(name)) return;
        found = after.find(name);
      }
      if (!found.isPresent()) throw new FindException("Module " + name + " not found");
      if (!active.add(name)) throw new ResolutionException("Cyclic dependence on " + name);
      ModuleDescriptor descriptor = found.get().descriptor();
      for (ModuleDescriptor.Requires edge : descriptor.requires()) {
        if (!edge.modifiers().contains(ModuleDescriptor.Requires.Modifier.STATIC)) visit(edge.name());
      }
      active.remove(name);
      chosen.put(name, found.get());
      if (descriptor.isAutomatic() && !automatic) {
        automatic = true;
        for (ModuleReference other : observable()) {
          if (other.descriptor().isAutomatic()) visit(other.descriptor().name());
        }
      }
    }

    Configuration resolve(Collection<String> roots, boolean bind) {
      for (String name : roots) visit(name);
      if (bind) {
        Set<ResolvedModule> ancestors = new LinkedHashSet<>();
        for (Configuration parent : parents) parent.collect(ancestors);
        Set<String> used = new LinkedHashSet<>();
        for (ResolvedModule module : ancestors) used.addAll(module.reference().descriptor().uses());
        Set<ModuleReference> candidates = observable();
        int previous;
        do {
          previous = chosen.size();
          for (ModuleReference reference : chosen.values()) used.addAll(reference.descriptor().uses());
          for (ModuleReference reference : candidates) {
            for (ModuleDescriptor.Provides provides : reference.descriptor().provides()) {
              if (used.contains(provides.service())) visit(reference.descriptor().name());
            }
          }
        } while (chosen.size() != previous);
      }
      return new Configuration(parents, chosen.values());
    }
  }
}
