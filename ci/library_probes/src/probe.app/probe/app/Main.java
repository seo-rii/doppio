package probe.app;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.lang.reflect.Method;
import java.util.Iterator;
import java.util.ServiceLoader;
import probe.friend.Secret;
import probe.observer.Observer;
import probe.spi.Greeting;

public final class Main {
    private static void check(boolean ok, String detail) {
        if (!ok) throw new AssertionError(detail);
    }

    public static void main(String[] args) throws Throwable {
        Module app = Main.class.getModule();
        Module lib = Greeting.class.getModule();
        Module other = Observer.class.getModule();
        check("probe.app".equals(app.getName()) && "probe.lib".equals(lib.getName()) &&
              "probe.observer".equals(other.getName()), "missing named-module ownership");
        ModuleLayer boot = ModuleLayer.boot();
        for (Module module : new Module[]{app, lib, other}) {
            check(module.getLayer() == boot && boot.findModule(module.getName()).orElseThrow() == module,
                  "module layer identity");
            check(boot.findLoader(module.getName()) == module.getClassLoader(), "module loader");
        }
        check(app.canRead(lib) && other.canRead(lib) && app.canRead(other) &&
              !lib.canRead(app) && !other.canRead(app), "readability graph");
        check(Secret.class.getModule() == lib && lib.getPackages().contains("probe.vault"), "package ownership");
        System.out.println("MODULES|named=3|layer=boot|loaders=matched|reads=directed");

        Iterator<Greeting> services = ServiceLoader.load(boot, Greeting.class).iterator();
        Greeting found = services.next();
        check(found.getClass().getModule() == lib && !services.hasNext() && "bound".equals(found.greet()) &&
              !lib.isExported("probe.impl", app), "service provider");
        System.out.println("SERVICE|provider=probe.lib|implementations=1|package=hidden");

        Class<?> vault = Class.forName(lib, "probe.vault.Record");
        check(vault != null && vault.getModule() == lib, "module-bound class lookup");
        check(lib.isExported("probe.friend", app) && !lib.isExported("probe.friend", other) &&
              !lib.isExported("probe.friend") && !lib.isOpen("probe.friend", app), "qualified export");
        check(lib.isOpen("probe.vault", app) && !lib.isOpen("probe.vault", other) &&
              !lib.isOpen("probe.vault"), "qualified open");
        MethodHandles.Lookup publicLookup = MethodHandles.publicLookup();
        check(!Object.class.getModule().canRead(lib) && publicLookup.accessClass(Greeting.class) == Greeting.class,
              "unqualified export without java.base read edge");
        check("bound".equals((String) publicLookup.findVirtual(Greeting.class, "greet",
              MethodType.methodType(String.class)).invokeExact(found)), "public lookup of exported method");
        try {
            publicLookup.accessClass(Secret.class);
            throw new AssertionError("public lookup used app's qualified export");
        } catch (IllegalAccessException expected) {}
        MethodHandles.Lookup lookup = MethodHandles.lookup();
        MethodType signature = MethodType.methodType(int.class);
        check(Secret.code() == 41 && (int) Secret.class.getMethod("code").invoke(null) == 41 &&
              (int) lookup.findStatic(Secret.class, "code", signature).invokeExact() == 41, "exported member");
        Method privateMethod = vault.getDeclaredMethod("code");
        check(privateMethod.trySetAccessible() && (int) privateMethod.invoke(null) == 43 &&
              (int) MethodHandles.privateLookupIn(vault, lookup).findStatic(vault, "code", signature)
                  .invokeExact() == 43, "opened member");
        System.out.println("ACCESS|probe.app|direct=41|reflection=41,43|lookup=41,43");
        Observer.denied(Secret.class, vault, found);
        System.out.println("DENIED|probe.observer|public=reflection,lookup|private=reflection,lookup");
    }
}
