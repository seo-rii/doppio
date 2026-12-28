package java.lang.foreign;

import java.util.Optional;

@FunctionalInterface
public interface SymbolLookup {
  Optional<MemorySegment> find(String name);
  static SymbolLookup loaderLookup() { return DoppioLinker.INSTANCE; }

  static SymbolLookup libraryLookup(String name, Arena arena) {
    java.util.Objects.requireNonNull(name);
    DoppioArena scope = (DoppioArena)java.util.Objects.requireNonNull(arena);
    scope.check();
    // Only modules registered with the VM may supply callable symbols.
    if (!name.equals("doppio") && !name.equals("doppio.wasm"))
      throw new IllegalArgumentException("Unknown WebAssembly library: " + name);
    return symbol -> {
      scope.check();
      return loaderLookup().find(symbol).map(address -> address.reinterpret(scope,null));
    };
  }

  static SymbolLookup libraryLookup(java.nio.file.Path path, Arena arena) {
    java.util.Objects.requireNonNull(arena);
    if (path.isAbsolute() || path.getNameCount() != 1)
      throw new IllegalArgumentException("Library is not registered: " + path);
    return libraryLookup(path.toString(),arena);
  }
  default MemorySegment findOrThrow(String name) {
    return find(name).orElseThrow(() -> new java.util.NoSuchElementException(name));
  }
  default SymbolLookup or(SymbolLookup other) {
    java.util.Objects.requireNonNull(other);
    return name -> find(name).or(() -> other.find(name));
  }
}
