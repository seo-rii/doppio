package legacy.app;

import java.util.Iterator;
import java.util.ServiceLoader;
import legacy.spi.Greeter;
import legacy.spi.Run;

public class Main {
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }
  public static void main(String[] args) {
    Module app = Main.class.getModule(), api = Greeter.class.getModule();
    Module plugin = ModuleLayer.boot().findModule("legacy.plugins").orElseThrow();
    check(app.canRead(api) && app.canRead(plugin));
    check(api.canRead(plugin) && plugin.canRead(api) && plugin.canRead(app));
    check(api.canRead(new ClassLoader(null) {}.getUnnamedModule()));
    check(api.getName().equals("legacy.contract") && api.getDescriptor().isAutomatic());
    check(api.getDescriptor().rawVersion().orElseThrow().equals("1.2"));
    check(plugin.getDescriptor().isAutomatic() && !plugin.getDescriptor().isOpen());
    check(plugin.getDescriptor().provides().iterator().next().providers().size() == 2);
    check(plugin.getDescriptor().exports().isEmpty() && plugin.getDescriptor().opens().isEmpty());
    check(plugin.isExported("legacy.plugin") && plugin.isOpen("legacy.plugin"));
    check(!plugin.isOpen("legacy.missing", app));
    check(api.canUse(Greeter.class) && api.addUses(String.class) == api);
    check(api.getDescriptor().uses().isEmpty() && Run.read() == 73);
    Iterator<Greeter> services = ServiceLoader.load(ModuleLayer.boot(), Greeter.class).iterator();
    ServiceLoader.Provider<Greeter> provider =
        ServiceLoader.load(ModuleLayer.boot(), Greeter.class).stream().findFirst().orElseThrow();
    check(provider.type().getName().equals("legacy.plugin.Greeting") && provider.get().value() == 73);
    Greeter instance = services.next();
    check(instance.value() == 73 && instance.getClass().getModule() == plugin);
    // Automatic descriptor derivation preserves repeated provider declarations.
    check(services.next().value() == 73 && !services.hasNext());
    System.out.println("MODULES|automatic|filename|manifest|reads|opens|constructor|service");
  }
}
