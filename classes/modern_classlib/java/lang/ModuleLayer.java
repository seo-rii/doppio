package java.lang;

import java.io.IOException;
import java.lang.module.Configuration;
import java.lang.module.ModuleDescriptor;
import java.lang.module.ModuleReader;
import java.lang.module.ModuleReference;
import java.lang.module.ResolvedModule;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;

/** The configuration describes stable reads. The VM also records the live
 * grants and maps defined packages to modules by loader identity. */
public final class ModuleLayer {
  private static final ModuleLayer EMPTY = new ModuleLayer(Configuration.empty(), new ModuleLayer[0], false);
  private static final ModuleLayer BOOT = new ModuleLayer(null, new ModuleLayer[] {EMPTY}, true);

  private final boolean bootstrap;
  private final ModuleLayer[] ancestors;
  private final Map<String, Module> members = new LinkedHashMap<>();
  private Configuration configuration;

  private ModuleLayer(Configuration configuration, ModuleLayer[] parents, boolean bootstrap) {
    this.configuration = configuration;
    this.ancestors = parents;
    this.bootstrap = bootstrap;
  }

  private static native Module[] namedModules();
  private static native Configuration configuration0(Module[] modules);
  private static native boolean register(ModuleLayer layer, Module[] modules);
  private static native void readEdge(Module source, Module target, boolean added);
  private static native void expose(Module source, String pkg, Module target, boolean deep);
  private static native void services(Module source, String service, String[] providers);

  public static ModuleLayer empty() { return EMPTY; }

  public static synchronized ModuleLayer boot() {
    if (BOOT.members.isEmpty()) {
      for (Module module : namedModules()) BOOT.members.put(module.getName(), module);
    }
    return BOOT;
  }

  public synchronized Configuration configuration() {
    if (configuration == null) configuration = configuration0(members.values().toArray(new Module[0]));
    return configuration;
  }

  public List<ModuleLayer> parents() { return Collections.unmodifiableList(Arrays.asList(ancestors)); }

  public Set<Module> modules() {
    return Collections.unmodifiableSet(new LinkedHashSet<>(members.values()));
  }

  public Optional<Module> findModule(String name) {
    Module module = members.get(Objects.requireNonNull(name));
    if (module != null) return Optional.of(module);
    for (ModuleLayer parent : ancestors) {
      Optional<Module> inherited = parent.findModule(name);
      if (inherited.isPresent()) return inherited;
    }
    return Optional.empty();
  }

  public ClassLoader findLoader(String name) {
    Optional<Module> module = findModule(name);
    if (!module.isPresent()) throw new IllegalArgumentException(name);
    return module.get().getClassLoader();
  }

  public String toString() { return String.join(", ", members.keySet()); }

  public ModuleLayer defineModulesWithOneLoader(Configuration config, ClassLoader parent) {
    return defineModulesWithOneLoader(config, Collections.singletonList(this), parent).layer();
  }

  public ModuleLayer defineModulesWithManyLoaders(Configuration config, ClassLoader parent) {
    return defineModulesWithManyLoaders(config, Collections.singletonList(this), parent).layer();
  }

  public ModuleLayer defineModules(Configuration config, Function<String, ClassLoader> mapper) {
    return defineModules(config, Collections.singletonList(this), mapper).layer();
  }

  public static Controller defineModulesWithOneLoader(Configuration config, List<ModuleLayer> parents,
                                                        ClassLoader parent) {
    return define(config, parents, parent, null, false);
  }

  public static Controller defineModulesWithManyLoaders(Configuration config, List<ModuleLayer> parents,
                                                          ClassLoader parent) {
    return define(config, parents, parent, null, true);
  }

  public static Controller defineModules(Configuration config, List<ModuleLayer> parents,
                                          Function<String, ClassLoader> mapper) {
    return define(config, parents, null, Objects.requireNonNull(mapper), false);
  }

  private static Controller define(Configuration config, List<ModuleLayer> parents, ClassLoader parent,
                                   Function<String, ClassLoader> mapper, boolean many) {
    ModuleLayer[] layers = parents.toArray(new ModuleLayer[0]);
    if (config.parents().size() != layers.length || layers.length == 0) {
      throw new IllegalArgumentException("Incorrect number of parents");
    }
    for (int i = 0; i < layers.length; ++i) {
      if (config.parents().get(i) != layers[i].configuration()) {
        throw new IllegalArgumentException("Parent configuration mismatch");
      }
    }
    ModuleLayer layer = new ModuleLayer(config, layers, false);
    LayerLoader shared = mapper == null && !many ? new LayerLoader(parent) : null;
    for (ResolvedModule resolved : config.modules()) {
      ModuleDescriptor descriptor = resolved.reference().descriptor();
      ClassLoader loader = mapper == null ? (many ? new LayerLoader(parent) : shared) : mapper.apply(resolved.name());
      if (loader == null || "java.base".equals(resolved.name())) {
        throw new LayerInstantiationException("Invalid loader assignment for " + resolved.name());
      }
      for (String pkg : descriptor.packages()) {
        if (pkg.equals("java") || pkg.startsWith("java.")) {
          throw new LayerInstantiationException("Prohibited package " + pkg);
        }
        if (mapper == null) ((LayerLoader) loader).local.put(pkg, resolved.reference());
      }
      layer.members.put(resolved.name(), new Module(layer, descriptor, loader));
    }
    if (mapper == null) {
      for (ResolvedModule source : config.modules()) {
        LayerLoader loader = (LayerLoader) layer.findLoader(source.name());
        for (ResolvedModule edge : source.reads()) {
          Module target = layer.locate(edge);
          if (target.getClassLoader() != loader && target.getClassLoader() != null) {
            loader.delegate(source.name(), target);
          }
        }
      }
    }
    if (!register(layer, layer.members.values().toArray(new Module[0]))) {
      throw new LayerInstantiationException("Module or package already assigned to loader");
    }
    for (ResolvedModule resolved : config.modules()) {
      Module module = layer.members.get(resolved.name());
      for (ResolvedModule edge : resolved.reads()) readEdge(module, layer.locate(edge), false);
      ModuleDescriptor descriptor = module.getDescriptor();
      for (ModuleDescriptor.Exports export : descriptor.exports()) {
        layer.declare(module, export.source(), export.targets(), false);
      }
      for (ModuleDescriptor.Opens open : descriptor.opens()) {
        layer.declare(module, open.source(), open.targets(), true);
      }
      for (String service : descriptor.uses()) services(module, service, null);
      for (ModuleDescriptor.Provides entry : descriptor.provides()) {
        services(module, entry.service(), entry.providers().toArray(new String[0]));
      }
    }
    return new Controller(layer);
  }

  // A same-named module in a child must not redirect an inherited read.
  private Module locate(ResolvedModule resolved) {
    if (configuration == resolved.configuration()) return members.get(resolved.name());
    for (ModuleLayer parent : ancestors) {
      Module target = parent.locate(resolved);
      if (target != null) return target;
    }
    return null;
  }

  private void declare(Module source, String pkg, Set<String> targets, boolean deep) {
    if (targets.isEmpty()) expose(source, pkg, null, deep);
    for (String name : targets) {
      Optional<Module> target = findModule(name);
      if (target.isPresent()) expose(source, pkg, target.get(), deep);
    }
  }

  public static final class Controller {
    private final ModuleLayer layer;

    private Controller(ModuleLayer layer) { this.layer = layer; }
    public ModuleLayer layer() { return layer; }

    private void check(Module source) {
      if (source.getLayer() != layer) throw new IllegalArgumentException("Module not in layer");
    }

    public Controller addReads(Module source, Module target) {
      check(source);
      readEdge(source, Objects.requireNonNull(target), true);
      return this;
    }

    private Controller grant(Module source, String pkg, Module target, boolean deep) {
      check(source);
      Objects.requireNonNull(target);
      if (pkg == null || !source.getPackages().contains(pkg)) throw new IllegalArgumentException(pkg);
      expose(source, pkg, target, deep);
      return this;
    }

    public Controller addExports(Module source, String pkg, Module target) {
      return grant(source, pkg, target, false);
    }

    public Controller addOpens(Module source, String pkg, Module target) {
      return grant(source, pkg, target, true);
    }

    public Controller enableNativeAccess(Module source) {
      check(source);
      source.enableNativeAccess();
      return this;
    }
  }

  /** Load an owned package from its own ModuleReader first. Readable
   * exports of other modules go to their exact defining loaders. */
  private static final class LayerLoader extends ClassLoader {
    private final Map<String, ModuleReference> local = new LinkedHashMap<>();
    private final Map<String, ClassLoader> remote = new LinkedHashMap<>();

    LayerLoader(ClassLoader parent) { super(parent); }

    private void route(String pkg, ClassLoader loader) {
      ClassLoader previous = remote.putIfAbsent(pkg, loader);
      if (previous != null && previous != loader) {
        throw new LayerInstantiationException("Conflicting loaders for " + pkg);
      }
    }

    void delegate(String source, Module target) {
      ClassLoader loader = target.getClassLoader();
      ModuleDescriptor descriptor = target.getDescriptor();
      if (descriptor.isAutomatic()) {
        for (String pkg : descriptor.packages()) route(pkg, loader);
      }
      for (ModuleDescriptor.Exports export : descriptor.exports()) {
        if (!export.isQualified() || export.targets().contains(source)) route(export.source(), loader);
      }
    }

    protected synchronized Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
      Class<?> cls = findLoadedClass(name);
      if (cls == null) {
        String pkg = name.substring(0, Math.max(0, name.lastIndexOf('.')));
        ModuleReference reference = local.get(pkg);
        ClassLoader next = remote.get(pkg);
        if (reference != null) cls = define(reference, name);
        else if (next != null) cls = next.loadClass(name);
        else return super.loadClass(name, resolve);
      }
      if (resolve) resolveClass(cls);
      return cls;
    }

    private Class<?> define(ModuleReference reference, String name) throws ClassNotFoundException {
      try (ModuleReader reader = reference.open()) {
        Optional<ByteBuffer> bytes = reader.read(name.replace('.', '/') + ".class");
        if (!bytes.isPresent()) throw new ClassNotFoundException(name);
        ByteBuffer buffer = bytes.get();
        try {
          byte[] data = new byte[buffer.remaining()];
          buffer.get(data);
          return defineClass(name, data, 0, data.length);
        } finally {
          reader.release(buffer);
        }
      } catch (IOException e) {
        throw new ClassNotFoundException(name, e);
      }
    }
  }
}
