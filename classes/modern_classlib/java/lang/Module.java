package java.lang;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.annotation.Annotation;
import java.lang.module.ModuleDescriptor;
import java.lang.module.ModuleReader;
import java.nio.ByteBuffer;
import java.util.Optional;
import java.lang.reflect.AnnotatedElement;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;

public final class Module implements AnnotatedElement {
  private String name;
  private ClassLoader loader;
  private String[] packages = new String[0];
  private ModuleLayer layer;
  private ModuleDescriptor declaration;
  private boolean openModule, automatic;
  private volatile boolean nativeAccess;

  private native boolean resourceVisible(String pkg);
  native void enableNativeAccess();

  private native boolean permits(String pkg, Module target, boolean deep);
  private native boolean reads(Module target);
  private native boolean uses(Class<?> service);
  private native void addReads0(Module other);
  private native void grant(String pn, Module other, boolean deep);
  private native void addUses0(Class<?> service);
  private native ModuleDescriptor descriptor();

  Module() {
  }

  Module(ModuleLayer layer, ModuleDescriptor descriptor, ClassLoader loader) {
    this.layer = layer;
    this.loader = loader;
    this.declaration = descriptor;
    this.name = descriptor.name();
    this.openModule = descriptor.isOpen();
    this.automatic = descriptor.isAutomatic();
    this.packages = descriptor.packages().toArray(new String[0]);
  }

  public boolean isNativeAccessEnabled() {
    return nativeAccess || "java.base".equals(name);
  }

  public boolean isNamed() {
    return name != null;
  }

  public String getName() {
    return name;
  }

  public ClassLoader getClassLoader() {
    return loader;
  }

  public ModuleDescriptor getDescriptor() {
    if (declaration != null) return declaration;
    return isNamed() ? descriptor() : null;
  }

  public ModuleLayer getLayer() {
    if (layer != null) return layer;
    return isNamed() ? ModuleLayer.boot() : null;
  }

  public boolean canRead(Module other) {
    Objects.requireNonNull(other);
    return !isNamed() || reads(other);
  }

  public Module addReads(Module other) {
    Objects.requireNonNull(other);
    if (isNamed()) addReads0(other);
    return this;
  }

  public boolean isExported(String pn, Module other) {
    Objects.requireNonNull(pn);
    Objects.requireNonNull(other);
    return !isNamed() || permits(pn, other, false);
  }

  public boolean isOpen(String pn, Module other) {
    Objects.requireNonNull(pn);
    Objects.requireNonNull(other);
    return !isNamed() || permits(pn, other, true);
  }

  public boolean isExported(String pn) {
    Objects.requireNonNull(pn);
    return !isNamed() || permits(pn, null, false);
  }

  public boolean isOpen(String pn) {
    Objects.requireNonNull(pn);
    return !isNamed() || permits(pn, null, true);
  }

  public Module addExports(String pn, Module other) {
    if (pn == null) throw new IllegalArgumentException("package is null");
    Objects.requireNonNull(other);
    if (isNamed()) grant(pn, other, false);
    return this;
  }

  public Module addOpens(String pn, Module other) {
    if (pn == null) throw new IllegalArgumentException("package is null");
    Objects.requireNonNull(other);
    if (isNamed()) grant(pn, other, true);
    return this;
  }

  public Module addUses(Class<?> service) {
    Objects.requireNonNull(service);
    if (isNamed()) addUses0(service);
    return this;
  }

  public boolean canUse(Class<?> service) {
    Objects.requireNonNull(service);
    return !isNamed() || uses(service);
  }

  public Set<String> getPackages() {
    // An unnamed module reports a detached, mutable snapshot of its
    // loader's packages. A named module exposes the fixed descriptor set.
    String[] current = !isNamed() && loader != null ? DoppioClassLoader.packageNames(loader, true) : packages;
    Set<String> snapshot = new HashSet<>(Arrays.asList(current));
    return isNamed() ? java.util.Collections.unmodifiableSet(snapshot) : snapshot;
  }

  public <T extends Annotation> T getAnnotation(Class<T> annotationClass) {
    Objects.requireNonNull(annotationClass);
    return null;
  }

  public Annotation[] getAnnotations() {
    return new Annotation[0];
  }

  public Annotation[] getDeclaredAnnotations() {
    return new Annotation[0];
  }

  public InputStream getResourceAsStream(String name) throws IOException {
    Objects.requireNonNull(name);
    if (name.startsWith("/")) name = name.substring(1);
    if (isNamed() && loader != null) {
      int slash = name.lastIndexOf('/');
      if (slash > 0 && !name.endsWith(".class")) {
        String pkg = name.substring(0, slash).replace('/', '.');
        if (getPackages().contains(pkg) && !resourceVisible(pkg)) return null;
      }
      try (ModuleReader reader = getLayer().configuration().findModule(this.name).get().reference().open()) {
        Optional<ByteBuffer> bytes = reader.read(name);
        if (!bytes.isPresent()) return null;
        ByteBuffer buffer = bytes.get();
        try {
          byte[] data = new byte[buffer.remaining()];
          buffer.get(data);
          return new ByteArrayInputStream(data);
        } finally {
          reader.release(buffer);
        }
      }
    }
    ClassLoader classLoader = loader;
    return classLoader == null ? ClassLoader.getSystemResourceAsStream(name) : classLoader.getResourceAsStream(name);
  }

  public String toString() {
    return isNamed() ? "module " + name : "unnamed module";
  }
}
