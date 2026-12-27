package live.app;

import java.lang.invoke.MethodHandles;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import live.spi.Controller;

public final class Main {
  private static final String HIDDEN = "live.hidden";
  private static void check(boolean value) {
    if (!value) throw new AssertionError();
  }

  private static void denied(Module owner, Module target) throws Exception {
    try {
      owner.addExports(HIDDEN, target);
      throw new AssertionError("foreign export");
    } catch (IllegalCallerException expected) {}
    try {
      owner.addReads(target);
      throw new AssertionError("foreign read");
    } catch (IllegalCallerException expected) {}
    try {
      owner.addUses(Controller.class);
      throw new AssertionError("foreign use");
    } catch (IllegalCallerException expected) {}
    try {
      Module.class.getMethod("addReads", Module.class).invoke(owner, target);
      throw new AssertionError("foreign reflective read");
    } catch (InvocationTargetException expected) {
      check(expected.getCause() instanceof IllegalCallerException);
    }
  }

  private static void noLookup(MethodHandles.Lookup lookup, Class<?> type) throws Exception {
    try {
      lookup.accessClass(type);
      throw new AssertionError("unexpected lookup");
    } catch (IllegalAccessException expected) {}
  }

  public static void main(String[] args) throws Exception {
    Module app = Main.class.getModule();
    Module owner = ModuleLayer.boot().findModule("live.library").orElseThrow();
    Module api = Controller.class.getModule();
    Controller grants = Controller.find();
    check(owner == grants.getClass().getModule());
    check(!app.canUse(Controller.class) && !app.canRead(owner));
    try {
      ServiceLoader.load(ModuleLayer.boot(), Controller.class);
      throw new AssertionError("missing uses");
    } catch (ServiceConfigurationError expected) {}
    check(app.addUses(Controller.class).addUses(Controller.class) == app && app.canUse(Controller.class));
    check(!app.getDescriptor().uses().contains(Controller.class.getName()));
    Controller service = ServiceLoader.load(ModuleLayer.boot(), Controller.class).iterator().next();
    check(service.getClass() == grants.getClass());

    denied(owner, app);
    try {
      owner.addOpens(HIDDEN, app);
      throw new AssertionError("foreign open");
    } catch (IllegalCallerException expected) {}
    try {
      app.addExports("missing.pkg", owner);
      throw new AssertionError("invalid export");
    } catch (IllegalArgumentException expected) {}
    try {
      app.addOpens("missing.pkg", owner);
      throw new AssertionError("invalid open");
    } catch (IllegalArgumentException expected) {}
    try {
      owner.addOpens(null, null);
      throw new AssertionError("null package");
    } catch (IllegalArgumentException expected) {}
    try {
      owner.addExports(null, app);
      throw new AssertionError("null package");
    } catch (IllegalArgumentException expected) {}
    try {
      owner.addReads(null);
      throw new AssertionError("null target");
    } catch (NullPointerException expected) {}

    Class<?> secret = Class.forName(owner, "live.hidden.Secret");
    Method pub = secret.getMethod("answer");
    Method priv = secret.getDeclaredMethod("other");
    MethodHandles.Lookup lookup = MethodHandles.lookup();
    check(!pub.canAccess(null) && !priv.trySetAccessible());
    noLookup(lookup, secret);
    check(grants.exportTo(app) == owner && grants.exportTo(app) == owner);
    check(owner.isExported(HIDDEN, app) && !owner.isExported(HIDDEN, api) && !owner.isExported(HIDDEN));
    check(!owner.isOpen(HIDDEN, app) && !priv.trySetAccessible());
    // Core reflection assumes readability. Lookup and symbolic references do not.
    check(pub.canAccess(null) && pub.invoke(null).equals(42));
    noLookup(lookup, secret);
    check(app.addReads(owner).addReads(owner) == app && app.canRead(owner));
    check(!owner.canRead(app) && lookup.accessClass(secret) == secret);
    check(lookup.unreflect(pub) != null && live.hidden.Secret.answer() == 42);
    noLookup(MethodHandles.publicLookup(), secret);
    try {
      MethodHandles.privateLookupIn(secret, lookup);
      throw new AssertionError("private lookup before open");
    } catch (IllegalAccessException expected) {}
    try {
      owner.addOpens(HIDDEN, api);
      throw new AssertionError("delegation by export alone");
    } catch (IllegalCallerException expected) {}
    check(grants.openTo(app) == owner && grants.openTo(app) == owner);
    check(owner.isOpen(HIDDEN, app) && !owner.isOpen(HIDDEN, api) && !owner.isOpen(HIDDEN));
    check(priv.trySetAccessible() && priv.invoke(null).equals(17));
    check(MethodHandles.privateLookupIn(secret, lookup).lookupClass() == secret);
    denied(owner, app);
    check(owner.addOpens(HIDDEN, api) == owner && owner.isOpen(HIDDEN, api) && owner.isExported(HIDDEN, api));

    Module first = new ClassLoader(null) {}.getUnnamedModule();
    Module second = new ClassLoader(null) {}.getUnnamedModule();
    check(!app.canRead(first) && !app.canRead(second));
    check(app.addReads(first).canRead(first) && !app.canRead(second));
    check(owner.addOpens(HIDDEN, first).isOpen(HIDDEN, first));
    check(!owner.isExported(HIDDEN, second) && !owner.isOpen(HIDDEN));
    check(first.addExports("a", owner).addReads(app).addOpens("b", owner).addUses(String.class) == first);
    check(first.canUse(String.class));
    System.out.println("MODULES|dynamic|caller|reflection|lookup|direct|delegated|unnamed|uses");
  }
}
