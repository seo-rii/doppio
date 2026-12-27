package java.lang.foreign;

import java.nio.ByteOrder;
import java.util.Objects;
import java.util.Optional;

public interface AddressLayout extends ValueLayout {
  Optional<MemoryLayout> targetLayout();
  AddressLayout withTargetLayout(MemoryLayout layout);
  AddressLayout withoutTargetLayout();
  AddressLayout withOrder(ByteOrder order);
  AddressLayout withByteAlignment(long alignment);
  AddressLayout withName(String name);
  AddressLayout withoutName();
}

final class DoppioAddress extends DoppioLayout implements AddressLayout {
  private final ByteOrder order;
  private final MemoryLayout target;
  DoppioAddress(ByteOrder order, long alignment, String label, MemoryLayout target) {
    super(Long.BYTES, alignment, label);
    this.order = Objects.requireNonNull(order);
    this.target = target;
  }
  public Class<?> carrier() { return MemorySegment.class; }
  public ByteOrder order() { return order; }
  public Optional<MemoryLayout> targetLayout() { return Optional.ofNullable(target); }
  public AddressLayout withTargetLayout(MemoryLayout layout) {
    return new DoppioAddress(order, alignment, label, Objects.requireNonNull(layout));
  }
  public AddressLayout withoutTargetLayout() { return new DoppioAddress(order, alignment, label, null); }
  public AddressLayout withOrder(ByteOrder o) { return new DoppioAddress(o, alignment, label, target); }
  public AddressLayout withByteAlignment(long n) { return new DoppioAddress(order, n, label, target); }
  public AddressLayout withName(String name) {
    return new DoppioAddress(order, alignment, Objects.requireNonNull(name), target);
  }
  public AddressLayout withoutName() { return new DoppioAddress(order, alignment, null, target); }
  public int hashCode() { return Objects.hash(order, alignment, label, target); }
  public boolean equals(Object other) {
    if (!(other instanceof DoppioAddress)) return false;
    DoppioAddress that = (DoppioAddress)other;
    return order == that.order && alignment == that.alignment && Objects.equals(label, that.label)
        && Objects.equals(target, that.target);
  }
}
