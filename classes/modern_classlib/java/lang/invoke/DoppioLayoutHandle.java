package java.lang.invoke;

import java.util.Objects;
import java.util.Optional;

/** Adapts a checked layout path to the existing signature-polymorphic dispatcher. */
public final class DoppioLayoutHandle extends VarHandle {
  private final MethodHandle operation;
  private final boolean aligned;

  public DoppioLayoutHandle(Class<?> carrier, Class<?>[] coordinates, MethodHandle operation, boolean aligned) {
    this(carrier, coordinates, operation, aligned, false);
  }

  private DoppioLayoutHandle(Class<?> carrier, Class<?>[] coordinates, MethodHandle operation,
      boolean aligned, boolean exact) {
    super(carrier, coordinates, false, exact);
    this.operation = operation;
    this.aligned = aligned;
  }

  private VarHandle view(boolean exact) {
    if (exact == exactBehavior) return this;
    return new DoppioLayoutHandle(valueType, coordinates.toArray(new Class<?>[0]), operation, aligned, exact);
  }

  public VarHandle withInvokeExactBehavior() { return view(true); }
  public VarHandle withInvokeBehavior() { return view(false); }
  public Optional<VarHandleDesc> describeConstable() { return Optional.empty(); }

  public boolean isAccessModeSupported(AccessMode mode) {
    Objects.requireNonNull(mode);
    if (mode == AccessMode.GET || mode == AccessMode.SET) return true;
    if (!aligned) return false;
    if (mode.family <= 1) return true;
    if (!valueType.isPrimitive() || valueType == int.class || valueType == long.class) return true;
    return mode.family <= 4 && (valueType == float.class || valueType == double.class);
  }

  public MethodHandle toMethodHandle(AccessMode mode) {
    if (!isAccessModeSupported(mode)) return super.toMethodHandle(mode);
    MethodType type = accessModeType(mode);
    return MethodHandles.insertArguments(operation, 0, Integer.valueOf(mode.family)).asCollector(Object[].class, type.parameterCount()).asType(type);
  }
}
