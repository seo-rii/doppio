package test.client;

import java.lang.invoke.MethodHandles;
import java.lang.reflect.Field;
import java.lang.reflect.InaccessibleObjectException;
import java.util.ConcurrentModificationException;
import java.util.Iterator;
import java.util.ServiceLoader;
import test.bridge.Bridge;
import test.hidden.Denied;
import test.spi.Count;

public final class Main {
    private static void require(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        ModuleLayer boot = ModuleLayer.boot();
        Module api = Count.class.getModule(), client = Main.class.getModule();
        Module provider = boot.findModule("test.provider").orElseThrow();
        require(client.getDescriptor().uses().contains(Count.class.getName()));
        require(client.canRead(api) && !client.canRead(provider));
        require(Count[].class.getModule() == api && Count.class.getClassLoader() == api.getClassLoader());
        require(Class.forName(api, "test.impl.Counter") == null);
        require(provider.getClassLoader().loadClass("test.impl.Counter").getModule() == provider);
        require(Class.forName(client, "test.client.Missing") == null);
        Bridge.check();
        ServiceLoader<Count> services = ServiceLoader.load(boot, Count.class);
        Iterator<Count> it = services.iterator();
        Count first = it.next();
        require(first.value() == 1 && !it.hasNext() && first == services.iterator().next());
        require(first.getClass().getModule() == provider && !provider.isExported("test.impl", client));
        services.reload();
        try {
            it.hasNext();
            throw new AssertionError("stale iterator");
        } catch (ConcurrentModificationException expected) {}
        require(services.iterator().next().value() == 2);

        // Compile-only --add-exports allows a real forbidden symbolic reference.
        try {
            Denied.value();
            throw new AssertionError("illegal direct reference");
        } catch (IllegalAccessError expected) {}
        Class<?> hidden = Class.forName(api, "test.hidden.Denied");
        try {
            MethodHandles.lookup().accessClass(hidden);
            throw new AssertionError("illegal class access");
        } catch (IllegalAccessException expected) {}
        try {
            MethodHandles.lookup().unreflect(hidden.getMethod("value"));
            throw new AssertionError("illegal unreflect");
        } catch (IllegalAccessException expected) {}
        Field field = hidden.getField("number");
        require(!field.canAccess(null) && !field.trySetAccessible());
        try {
            field.canAccess(first);
            throw new AssertionError("static field accepted a receiver");
        } catch (IllegalArgumentException expected) {}
        try {
            field.setAccessible(true);
            throw new AssertionError("illegal deep access");
        } catch (InaccessibleObjectException expected) {}
        try {
            field.getInt(null);
            throw new AssertionError("illegal field access");
        } catch (IllegalAccessException expected) {}
        System.out.println("MODULES|transitive|service-only|cache|reload|uses|direct-denied|field-denied|" + args.length);
    }
}
