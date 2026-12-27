package host.app;

import host.spi.Tone;
import java.io.IOException;
import java.io.InputStream;
import java.lang.module.Configuration;
import java.lang.module.FindException;
import java.lang.module.ModuleFinder;
import java.lang.module.ModuleReader;
import java.lang.module.ModuleReference;
import java.lang.module.ResolvedModule;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.ByteBuffer;
import java.nio.file.Paths;
import java.util.List;
import java.util.ServiceLoader;
import java.util.Set;

public final class Main {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  private static void inspect(ModuleReference reference, String resource) throws Exception {
    check(reference.location().isPresent());
    ModuleReader reader = reference.open();
    try (reader) {
      check(reader.find("module-info.class").isPresent() && reader.find("no/such/file").isEmpty());
      check(reader.find("../module-info.class").isEmpty());
      check(reader.list().toList().contains(resource));
      ByteBuffer bytes = reader.read(resource).get();
      check(bytes.getInt() == 0xcafebabe);
      reader.release(bytes);
    }
    try {
      reader.find(resource);
      throw new AssertionError();
    } catch (IOException expected) {}
  }

  private static Class<?> run(ModuleLayer layer, boolean shared) throws Exception {
    Module bridge = layer.findModule("layer.bridge").get();
    Module api = layer.findModule("layer.api").get();
    Module provider = layer.findModule("layer.provider").get();
    check(layer.modules().size() == 3 && layer.parents().equals(List.of(ModuleLayer.boot())));
    check(bridge.getLayer() == layer && bridge.getClassLoader() == layer.findLoader("layer.bridge"));
    // Preview on 21 and final on 25. Leave preview compilation disabled.
    Method nativeAccess = Module.class.getMethod("isNativeAccessEnabled");
    check(!(boolean) nativeAccess.invoke(bridge) && (boolean) nativeAccess.invoke(Object.class.getModule()));
    check(bridge.canRead(api) && !api.canRead(bridge) && !bridge.canRead(provider));
    check((api.getClassLoader() == bridge.getClassLoader()) == shared);
    Class<?> entry = Class.forName(bridge, "layer.entry.Call");
    check(entry != null && entry.getModule() == bridge && Class.forName(api, entry.getName()) == null);
    check((int) entry.getMethod("invoke").invoke(null) == 42);
    check(bridge.isExported("layer.entry", Main.class.getModule()) && !bridge.isExported("layer.entry"));
    ServiceLoader<Tone> services = ServiceLoader.load(layer, Tone.class);
    check(services.stream().findFirst().get().type().getModule() == provider);
    check(services.findFirst().get().label().equals("plugin"));
    check(ServiceLoader.load(Tone.class, bridge.getClassLoader()).findFirst().get().getClass().getModule() == provider);
    return entry;
  }

  public static void main(String[] args) throws Exception {
    ModuleLayer boot = ModuleLayer.boot();
    Module host = Main.class.getModule();
    Configuration parent = boot.configuration();
    Resolution.verify(parent);
    check(ModuleLayer.empty().configuration() == Configuration.empty());
    check(boot.parents().equals(List.of(ModuleLayer.empty())) && parent.parents().equals(List.of(Configuration.empty())));
    check(ModuleFinder.ofSystem().find("java.base").isPresent());
    check(parent.findModule("host.app").get().reference().descriptor() == host.getDescriptor());
    check(ServiceLoader.load(boot, Tone.class).findFirst().isEmpty());
    ModuleFinder none = ModuleFinder.of();
    ModuleFinder finder = ModuleFinder.of(Paths.get(args[0]));
    check(finder.findAll().size() == 3);
    check(ModuleFinder.compose(none, finder, finder).findAll().equals(finder.findAll()));
    check(finder.find("absent").isEmpty());
    inspect(finder.find("layer.bridge").get(), "layer/entry/Call.class");
    inspect(finder.find("layer.provider").get(), "layer/impl/Plugin.class");
    Set<String> roots = Set.of("layer.bridge");
    try {
      parent.resolve(finder, none, List.of("absent"));
      throw new AssertionError();
    } catch (FindException expected) {}
    Configuration plain = parent.resolve(none, finder, roots);
    check(plain.modules().size() == 2 && plain.findModule("layer.provider").isEmpty());
    Configuration config = Configuration.resolveAndBind(finder, List.of(parent), none, roots);
    ResolvedModule bridge = config.findModule("layer.bridge").get();
    check(config.modules().size() == 3 && config.parents().equals(List.of(parent)));
    check(bridge.configuration() == config && bridge.reference() == finder.find("layer.bridge").get());
    check(bridge.reads().contains(config.findModule("layer.api").get()));
    check(bridge.reads().contains(parent.findModule("host.app").get()));
    check(bridge.reads().contains(parent.findModule("java.base").get()));
    try {
      bridge.reads().clear();
      throw new AssertionError();
    } catch (UnsupportedOperationException expected) {}
    ClassLoader loader = Main.class.getClassLoader();
    try {
      ModuleLayer.empty().defineModulesWithOneLoader(config, loader);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    ModuleLayer.Controller controller = ModuleLayer.defineModulesWithManyLoaders(config, List.of(boot), loader);
    ModuleLayer many = controller.layer(), one = boot.defineModulesWithOneLoader(config, loader);
    check(run(many, false) != run(one, true));
    check(ServiceLoader.load(boot, Tone.class).findFirst().isEmpty());
    check(ServiceLoader.load(ModuleLayer.empty(), Tone.class).findFirst().isEmpty());

    Module module = many.findModule("layer.bridge").get(), peer = one.findModule("layer.bridge").get();
    Module provider = many.findModule("layer.provider").get();
    Class<?> secret = Class.forName(module, "layer.hidden.Secret");
    Method visible = secret.getMethod("visible"), hidden = secret.getDeclaredMethod("hidden");
    check(!visible.canAccess(null) && !hidden.trySetAccessible());
    String resource = "layer/hidden/payload.txt";
    check(module.getResourceAsStream(resource) == null);
    try (InputStream bytes = module.getResourceAsStream("layer/hidden/Secret.class")) {
      check(bytes.read() == 0xca);
    }
    try {
      controller.addReads(peer, provider);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    check(controller.addReads(module, provider).addExports(module, "layer.hidden", host) == controller);
    check(module.canRead(provider) && !peer.canRead(provider));
    check((int) visible.invoke(null) == 9 && !hidden.trySetAccessible());
    check(module.getResourceAsStream(resource) == null && !peer.isExported("layer.hidden", host));
    controller.addOpens(module, "layer.hidden", host);
    check(hidden.trySetAccessible() && (int) hidden.invoke(null) == 8);
    try (InputStream input = module.getResourceAsStream("/" + resource)) {
      check(input.read() == 'l');
    }
    check(!bridge.reads().contains(config.findModule("layer.provider").get()));
    try {
      controller.addExports(module, "missing", host);
      throw new AssertionError();
    } catch (IllegalArgumentException expected) {}
    Configuration apiOnly = parent.resolve(finder, none, Set.of("layer.api"));
    URL path = finder.find("layer.api").get().location().get().toURL();
    try (URLClassLoader custom = new URLClassLoader(new URL[] {path}, loader)) {
      ModuleLayer own = boot.defineModules(apiOnly, name -> custom);
      Module api = own.findModule("layer.api").get();
      check(api.getClassLoader() == custom && custom.loadClass("layer.api.Answer").getModule() == api);
      try {
        boot.defineModules(apiOnly, name -> custom);
        throw new AssertionError();
      } catch (LayerInstantiationException expected) {}
    }
    System.out.println("MODULES|layers|finder|reader|resolve|bind|one|many|custom|controller|services|resources");
  }
}
