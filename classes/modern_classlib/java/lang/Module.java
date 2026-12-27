package java.lang;

import java.io.IOException;
import java.io.InputStream;
import java.lang.annotation.Annotation;
import java.lang.module.ModuleDescriptor;
import java.lang.reflect.AnnotatedElement;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;

public final class Module implements AnnotatedElement {
  private String name;
  private ClassLoader loader;
  private String[] packages = new String[0];

  private native boolean permits(String pkg, Module target, boolean deep);
  private native boolean reads(Module target);
  private native boolean uses(String service);
  private native ModuleDescriptor descriptor();

  Module() {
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
    return isNamed() ? descriptor() : null;
  }

  public ModuleLayer getLayer() {
    return isNamed() ? ModuleLayer.boot() : null;
  }

  public boolean canRead(Module other) {
    Objects.requireNonNull(other);
    return !isNamed() || reads(other);
  }

  public Module addReads(Module other) {
    Objects.requireNonNull(other);
    if (isNamed()) throw new UnsupportedOperationException("addReads");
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
    Objects.requireNonNull(pn);
    Objects.requireNonNull(other);
    if (isNamed()) throw new UnsupportedOperationException("addExports");
    return this;
  }

  public Module addOpens(String pn, Module other) {
    Objects.requireNonNull(pn);
    Objects.requireNonNull(other);
    if (isNamed()) throw new UnsupportedOperationException("addOpens");
    return this;
  }

  public Module addUses(Class<?> service) {
    Objects.requireNonNull(service);
    if (isNamed()) throw new UnsupportedOperationException("addUses");
    return this;
  }

  public boolean canUse(Class<?> service) {
    Objects.requireNonNull(service);
    return !isNamed() || uses(service.getName());
  }

  public Set<String> getPackages() {
    // An unnamed module reports a detached, mutable snapshot of its
    // loader's packages. A named module exposes the fixed descriptor set.
    Set<String> snapshot = new HashSet<>(Arrays.asList(packages));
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
    ClassLoader classLoader = loader;
    return classLoader == null ? ClassLoader.getSystemResourceAsStream(name) : classLoader.getResourceAsStream(name);
  }

  public String toString() {
    return isNamed() ? "module " + name : "unnamed module";
  }
}
