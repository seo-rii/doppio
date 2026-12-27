package java.lang.module;

import java.util.Set;

public final class ResolvedModule {
  private final Configuration configuration;
  private final ModuleReference reference;

  ResolvedModule(Configuration configuration, ModuleReference reference) {
    this.configuration = configuration;
    this.reference = reference;
  }

  public Configuration configuration() { return configuration; }
  public ModuleReference reference() { return reference; }
  public String name() { return reference.descriptor().name(); }
  public Set<ResolvedModule> reads() { return configuration.reads(this); }
  public int hashCode() { return configuration.hashCode() ^ reference.hashCode(); }
  public boolean equals(Object other) {
    if (!(other instanceof ResolvedModule)) return false;
    ResolvedModule module = (ResolvedModule) other;
    return configuration == module.configuration && reference.equals(module.reference);
  }
  public String toString() { return System.identityHashCode(configuration) + "/" + name(); }
}
