package mix.app;

import java.io.ByteArrayInputStream;
import java.lang.module.InvalidModuleDescriptorException;
import java.lang.module.ModuleDescriptor;
import java.lang.module.ModuleDescriptor.Requires;
import java.lang.module.ModuleDescriptor.Version;
import java.lang.reflect.AccessFlag;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;
import mix.spi.Calls;
import mix.spi.Echo;

final class Descriptors {
  private static void check(boolean valid) {
    if (!valid) throw new AssertionError();
  }

  private static void builder() {
    ModuleDescriptor.Builder b = ModuleDescriptor.newModule("consumer.demo")
      .requires(Set.of(Requires.Modifier.STATIC, Requires.Modifier.TRANSITIVE), "dep.example", Version.parse("1.2"))
      .exports("consumer.api", Set.of("reader.demo"))
      .opens("consumer.internal")
      .uses("api.Service")
      .provides("api.Service", List.of("impl.One", "impl.Two"))
      .mainClass("app.Run")
      .version("2.3-beta+4");
    ModuleDescriptor descriptor = b.build();
    check(descriptor.toNameAndVersion().equals("consumer.demo@2.3-beta+4"));
    check(descriptor.version().orElseThrow().compareTo(Version.parse("2.3")) < 0);
    check(Version.parse("1").compareTo(Version.parse("1.0.0")) == 0);
    check(Version.parse("2.10").compareTo(Version.parse("2.2")) > 0);
    check(descriptor.packages().equals(Set.of("app", "impl", "consumer.api", "consumer.internal")));
    check(descriptor.requires().size() == 2 && descriptor.opens().size() == 1);
    check(descriptor.exports().iterator().next().isQualified());
    check(descriptor.exports().iterator().next().targets().equals(Set.of("reader.demo")));
    check(!descriptor.opens().iterator().next().isQualified());
    check(descriptor.provides().iterator().next().providers().equals(List.of("impl.One", "impl.Two")));
    for (Requires dep : descriptor.requires()) {
      if (dep.name().equals("java.base")) check(dep.modifiers().contains(Requires.Modifier.MANDATED));
      else {
        check(dep.accessFlags().equals(Set.of(AccessFlag.STATIC_PHASE, AccessFlag.TRANSITIVE)));
        check(dep.compiledVersion().orElseThrow().equals(Version.parse("1.2")));
      }
    }
    check(descriptor.equals(b.build()) && descriptor.compareTo(b.build()) == 0 &&
        descriptor.hashCode() == b.build().hashCode());
    b.packages(Set.of("extra"));
    check(!descriptor.packages().contains("extra") && !descriptor.equals(b.build()));

    try {
      descriptor.provides().iterator().next().providers().add("impl.Other");
      throw new AssertionError("mutable providers");
    } catch (UnsupportedOperationException expected) {}
    try {
      b.uses("api.Service");
      throw new AssertionError("duplicate uses");
    } catch (IllegalStateException expected) {}
    try {
      ModuleDescriptor.newAutomaticModule("auto.demo").requires("x");
      throw new AssertionError("automatic dependency");
    } catch (IllegalStateException expected) {}
    try {
      ModuleDescriptor.newOpenModule("open.demo").opens("pkg");
      throw new AssertionError("open package");
    } catch (IllegalStateException expected) {}
    try {
      ModuleDescriptor.newModule("bad.3name");
      throw new AssertionError("invalid module name");
    } catch (IllegalArgumentException expected) {}
  }

  static void verify(String[] args) throws Exception {
    builder();
    ModuleDescriptor live = Echo.class.getModule().getDescriptor();
    check(live == Echo.class.getModule().getDescriptor());
    check(live.exports().size() == 1 && live.exports().iterator().next().source().equals("mix.spi"));
    check(live.packages().equals(Set.of("mix.spi", "mix.hidden")));
    Module providerModule = ModuleLayer.boot().findModule("mix.provider").orElseThrow();
    ModuleDescriptor plugin = providerModule.getDescriptor();
    check(plugin.exports().iterator().next().targets().equals(Set.of("mix.api")));
    check(plugin.opens().iterator().next().targets().equals(Set.of("mix.api")));
    check(!providerModule.isOpen("mix.impl", Descriptors.class.getModule()));
    java.lang.reflect.Constructor<?> hidden = Class.forName(providerModule, "mix.impl.Named").getConstructor();
    Supplier<Boolean> attempt = hidden::trySetAccessible;
    check(!attempt.get() && !hidden.canAccess(null));
    check(plugin.provides().size() == 5);
    boolean factory = false;
    for (ModuleDescriptor.Provides declaration : plugin.provides()) {
      if (declaration.service().equals(Calls.Product.class.getName())) {
        check(declaration.providers().equals(List.of("mix.impl.Providers$Factory")));
        factory = true;
      }
    }
    check(factory);
    if (args.length == 0) return;
    Path path = Paths.get(args[0]).getParent().resolve("mix.api").resolve("module-info.class");
    byte[] bytes = Files.readAllBytes(path);
    ByteBuffer original = ByteBuffer.allocate(bytes.length + 4);
    original.put((byte) 7).put(bytes);
    original.position(1);
    ByteBuffer view = original.asReadOnlyBuffer();
    Supplier<Set<String>> packages = new Supplier<Set<String>>() {
      public Set<String> get() { return Set.of("mix.spi", "mix.hidden"); }
    };
    ModuleDescriptor decoded = ModuleDescriptor.read(view, packages);
    check(decoded.equals(live) && decoded.compareTo(live) == 0 && view.remaining() == 3);
    ByteArrayInputStream stream = new ByteArrayInputStream(Arrays.copyOf(bytes, bytes.length + 1));
    check(ModuleDescriptor.read(stream, packages).equals(live) && stream.available() == 1);
    check(ModuleDescriptor.read(ByteBuffer.wrap(bytes)).packages().equals(Collections.singleton("mix.spi")));
    check(ModuleDescriptor.read(new ByteArrayInputStream(bytes)).requires().equals(live.requires()));
    try {
      ModuleDescriptor.read(ByteBuffer.wrap(Arrays.copyOf(bytes, bytes.length - 1)));
      throw new AssertionError("truncated module-info");
    } catch (InvalidModuleDescriptorException expected) {}
    try {
      ModuleDescriptor.read(ByteBuffer.wrap(bytes), Collections::emptySet);
      throw new AssertionError("incomplete package set");
    } catch (InvalidModuleDescriptorException expected) {}
  }
}
