package java.lang.invoke;

import java.nio.*;
import java.util.*;
import java.util.function.*;

/** Byte views and combinators enter the same signature-polymorphic invocation
 * path as field, array and memory-layout handles. */
public final class DoppioViews extends VarHandle {
  private interface Access {
    Object apply(AccessMode mode, Object[] arguments) throws Throwable;
  }
  private final Predicate<AccessMode> supported;
  private final Access operation;

  private DoppioViews(Class<?> value, List<Class<?>> coords, boolean exact,
                      Predicate<AccessMode> modes, Access operation) {
    super(value,coords.toArray(new Class<?>[0]),false,exact);
    this.supported = modes;
    this.operation = operation;
  }
  private VarHandle view(boolean exact) {
    return exact == exactBehavior ? this : new DoppioViews(valueType,coordinates,exact,supported,operation);
  }
  public VarHandle withInvokeBehavior() { return view(false); }
  public VarHandle withInvokeExactBehavior() { return view(true); }
  public boolean isAccessModeSupported(AccessMode mode) { return supported.test(Objects.requireNonNull(mode)); }
  public Optional<VarHandleDesc> describeConstable() { return Optional.empty(); }
  public Object access(AccessMode mode, Object[] args) throws Throwable { return operation.apply(mode,args); }
  public MethodHandle toMethodHandle(AccessMode mode) {
    if (!isAccessModeSupported(mode)) return super.toMethodHandle(mode);
    MethodType type = accessModeType(mode);
    try {
      MethodHandle mh = MethodHandles.publicLookup().findVirtual(DoppioViews.class,"access",
          MethodType.methodType(Object.class,AccessMode.class,Object[].class));
      return MethodHandles.insertArguments(mh,0,this,mode).asCollector(Object[].class,type.parameterCount()).asType(type);
    } catch (ReflectiveOperationException impossible) { throw new InternalError(impossible); }
  }

  static VarHandle byteArrayViewVarHandle(Class<?> view, ByteOrder order, boolean legacy) {
    return bytes(view, order, true, legacy);
  }
  static VarHandle byteBufferViewVarHandle(Class<?> view, ByteOrder order, boolean legacy) {
    return bytes(view, order, false, legacy);
  }

  private static VarHandle bytes(Class<?> view, ByteOrder order, boolean array, boolean legacy) {
    Objects.requireNonNull(order);
    Class<?> t = view.getComponentType();
    if (t == null) throw new IllegalArgumentException("Not an array type");
    if (!t.isPrimitive() || t == byte.class || t == boolean.class) throw new UnsupportedOperationException();
    int size = t == short.class || t == char.class ? 2 : t == int.class || t == float.class ? 4 : 8;
    return new DoppioViews(t,Arrays.asList(array ? byte[].class : ByteBuffer.class,int.class),false,
        mode -> mode == AccessMode.GET || mode == AccessMode.SET ||
            ((!array || legacy) && (mode.family <= 1 || t == int.class || t == long.class ||
                mode.family <= 4 && (t == float.class || t == double.class))),
        (mode,args) -> {
          ByteBuffer data = (array ? ByteBuffer.wrap((byte[])args[0]) : ((ByteBuffer)args[0]).duplicate()).order(order);
          int at = (Integer)args[1];
          if (mode.family != 0 && data.isReadOnly()) throw new ReadOnlyBufferException();
          if (at < 0 || at > data.limit() - size) {
            if (array) throw new ArrayIndexOutOfBoundsException(at);
            throw new IndexOutOfBoundsException(at);
          }
          if (mode != AccessMode.GET && mode != AccessMode.SET) {
            int base = data.hasArray() ? data.arrayOffset() : 0;
            if (!legacy && !data.isDirect() || (base + at) % size != 0)
              throw new IllegalStateException("Misaligned access");
          }
          synchronized (VarHandle.class) {
            Object previous = read(t,data,at);
            if (mode.family == 0) return previous;
            Object value = args[2];
            if (mode.family == 2 || mode.family == 3) {
              boolean equal = t == float.class ? Float.floatToRawIntBits((Float)previous) == Float.floatToRawIntBits((Float)value) :
                  t == double.class ? Double.doubleToRawLongBits((Double)previous) == Double.doubleToRawLongBits((Double)value) :
                  previous.equals(value);
              if (equal) write(t,data,at,args[3]);
              return mode.family == 2 ? Boolean.valueOf(equal) : previous;
            }
            if (mode.family >= 5) {
              long x = ((Number)previous).longValue(), y = ((Number)value).longValue();
              long result = mode.family == 5 ? x+y : mode.family == 6 ? x|y : mode.family == 7 ? x&y : x^y;
              if (t == int.class) value = Integer.valueOf((int)result);
              else value = Long.valueOf(result);
            }
            write(t,data,at,value);
            return mode.family == 1 ? null : previous;
          }
        });
  }

  private static Object read(Class<?> t, ByteBuffer b, int i) {
    if (t == int.class) return b.getInt(i);
    if (t == long.class) return b.getLong(i);
    if (t == char.class) return b.getChar(i);
    if (t == short.class) return b.getShort(i);
    if (t == float.class) return b.getFloat(i);
    return b.getDouble(i);
  }

  private static void write(Class<?> t, ByteBuffer b, int i, Object v) {
    if (t == int.class) b.putInt(i,(Integer)v);
    else if (t == long.class) b.putLong(i,(Long)v);
    else if (t == char.class) b.putChar(i,(Character)v);
    else if (t == short.class) b.putShort(i,(Short)v);
    else if (t == float.class) b.putFloat(i,(Float)v);
    else b.putDouble(i,(Double)v);
  }

  // Adapt only the coordinate prefix. Each access mode retains its own
  // trailing expected/new values and its original return type.
  private static VarHandle coordinates(VarHandle target, BiFunction<MethodHandle,Integer,MethodHandle> adapt) {
    int n = target.coordinates.size();
    MethodHandle getter = adapt.apply(target.toMethodHandle(AccessMode.GET),n);
    return new DoppioViews(target.valueType,getter.type().parameterList(),target.exactBehavior,
        target::isAccessModeSupported, (mode,args) -> {
          MethodHandle mh = mode == AccessMode.GET ? getter : adapt.apply(target.toMethodHandle(mode),n);
          return mh.invokeWithArguments(args);
        });
  }

  static VarHandle filterCoordinates(VarHandle target, int position, MethodHandle... functions) {
    MethodHandle[] saved = functions.clone();
    for (MethodHandle filter : saved) Objects.requireNonNull(filter);
    return coordinates(target,(mh,n) -> MethodHandles.filterArguments(mh,position,saved));
  }

  static VarHandle collectCoordinates(VarHandle target, int position, MethodHandle function) {
    return coordinates(target,(mh,n) -> MethodHandles.collectArguments(mh,position,function));
  }

  static VarHandle insertCoordinates(VarHandle target, int position, Object... values) {
    Object[] saved = values.clone();
    return coordinates(target,(mh,n) -> MethodHandles.insertArguments(mh,position,saved));
  }

  static VarHandle dropCoordinates(VarHandle target, int position, Class<?>... types) {
    Class<?>[] saved = types.clone();
    return coordinates(target,(mh,n) -> MethodHandles.dropArguments(mh,position,saved));
  }

  static VarHandle permuteCoordinates(VarHandle target, List<Class<?>> types, int... indices) {
    List<Class<?>> saved = new ArrayList<>(types);
    int[] reorder = indices.clone();
    if (indices.length != target.coordinates.size()) throw new IllegalArgumentException("Wrong reorder length");
    return coordinates(target,(mh,n) -> {
      MethodType type = mh.type();
      int[] map = Arrays.copyOf(reorder,type.parameterCount());
      for (int i = n; i < map.length; i++) map[i] = saved.size() + i - n;
      return MethodHandles.permuteArguments(mh,type.dropParameterTypes(0,n).insertParameterTypes(0,saved),map);
    });
  }

  static VarHandle filterValue(VarHandle target, MethodHandle to, MethodHandle from) {
    MethodType a = to.type(), b = from.type();
    int n = a.parameterCount() - 1;
    if (n < 0 || b.parameterCount() != n+1 || a.returnType() != target.valueType ||
        b.parameterType(n) != target.valueType || a.parameterType(n) != b.returnType() ||
        !a.parameterList().subList(0,n).equals(b.parameterList().subList(0,n)))
      throw new IllegalArgumentException("Incompatible value filters");
    List<Class<?>> coords = new ArrayList<>(target.coordinates);
    coords.addAll(a.parameterList().subList(0,n));
    return new DoppioViews(b.returnType(),coords,target.exactBehavior,target::isAccessModeSupported,(mode,args) -> {
      int start = target.coordinates.size();
      Object[] actual = Arrays.copyOf(args,args.length-n);
      Object[] filter = Arrays.copyOfRange(args,start,start+n+1);
      for (int i = start; i < actual.length; i++) {
        filter[n] = args[i+n];
        actual[i] = to.invokeWithArguments(filter);
      }
      Object result = target.toMethodHandle(mode).invokeWithArguments(actual);
      if (mode.family == 1 || mode.family == 2) return result;
      filter[n] = result;
      return from.invokeWithArguments(filter);
    });
  }
}
