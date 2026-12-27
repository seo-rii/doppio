package java.lang.foreign;

import java.util.Optional;

@FunctionalInterface
public interface SymbolLookup {
  Optional<MemorySegment> find(String name);
  default MemorySegment findOrThrow(String name) {
    return find(name).orElseThrow(() -> new java.util.NoSuchElementException(name));
  }
  default SymbolLookup or(SymbolLookup other) {
    java.util.Objects.requireNonNull(other);
    return name -> find(name).or(() -> other.find(name));
  }
}
