package java.lang.foreign;

import java.lang.invoke.*;
import java.nio.ByteOrder;
import java.util.*;
import static java.lang.foreign.ValueLayout.*;

/** Native calls to host-granted functions, fixed WebAssembly exports and arena-owned guest callbacks.
 * A numeric address is never a capability to invoke code. */
public final class DoppioLinker implements Linker, SymbolLookup {
  static final DoppioLinker INSTANCE = new DoppioLinker();
  private final Map<String, MemorySegment> symbols = new HashMap<>();
  private final Map<String, MemoryLayout> layouts;

  private DoppioLinker() {
    Map<String, MemoryLayout> types = new HashMap<>();
    canonical(types, ADDRESS, "void*");
    canonical(types, JAVA_BOOLEAN, "bool", "jboolean");
    canonical(types, JAVA_BYTE, "char", "int8_t", "jbyte");
    canonical(types, JAVA_SHORT, "short", "int16_t", "jshort");
    canonical(types, JAVA_CHAR, "jchar");
    canonical(types, JAVA_INT, "int", "int32_t", "wchar_t", "jint");
    canonical(types, JAVA_LONG, "long", "long long", "int64_t", "size_t", "jlong");
    canonical(types, JAVA_FLOAT, "float", "jfloat");
    canonical(types, JAVA_DOUBLE, "double", "jdouble");
    layouts = Collections.unmodifiableMap(types);
  }

  private static void canonical(Map<String, MemoryLayout> types, MemoryLayout layout, String... names) {
    for (String name : names) types.put(name, layout);
  }

  public Map<String, MemoryLayout> canonicalLayouts() { return layouts; }
  public SymbolLookup defaultLookup() { return this; }

  public synchronized Optional<MemorySegment> find(String name) {
    Objects.requireNonNull(name);
    MemorySegment previous = symbols.get(name);
    if (previous != null) return Optional.of(previous);
    String signature = signature0(name);
    if (signature == null) return Optional.empty();
    DoppioSegment symbol = (DoppioSegment)Arena.global().allocate(0);
    symbol.function = new Function(name, signature, null);
    symbols.put(name, symbol);
    return Optional.of(symbol);
  }

  static final class Function {
    final String name, signature;
    final Object library;
    final MethodHandle target;
    FunctionDescriptor callbackType;
    Function(String name, String signature, MethodHandle target) {
      this(name,signature,target,null);
    }
    Function(String name, String signature, MethodHandle target, Object library) {
      this.library = library;
      this.name = name;
      this.signature = signature;
      this.target = target;
    }
  }

  static char kind(MemoryLayout layout) {
    if (layout instanceof ValueLayout && layout.byteAlignment() == layout.byteSize()
        && ((ValueLayout)layout).order() == ByteOrder.nativeOrder()) {
      if (layout instanceof AddressLayout) return 'P';
      if (layout instanceof OfBoolean) return 'Z';
      if (layout instanceof OfByte) return 'B';
      if (layout instanceof OfShort) return 'S';
      if (layout instanceof OfChar) return 'C';
      if (layout instanceof OfInt) return 'I';
      if (layout instanceof OfLong) return 'J';
      if (layout instanceof OfFloat) return 'F';
      if (layout instanceof OfDouble) return 'D';
    }
    throw new IllegalArgumentException("Expected a native-order scalar with natural alignment");
  }

  private static String signature(FunctionDescriptor descriptor, Option[] options) {
    int seen = 0, variadic = -1;
    for (Option option : options) {
      DoppioOption setting = (DoppioOption)Objects.requireNonNull(option);
      int bit = 1 << setting.kind;
      if ((seen & bit) != 0) throw new IllegalArgumentException("Duplicate linker option");
      seen |= bit;
      if (setting.kind == 2) {
        variadic = setting.value;
        if (setting.value > descriptor.argumentLayouts().size()) throw new IllegalArgumentException("Invalid variadic index");
        for (int i = setting.value; i < descriptor.argumentLayouts().size(); i++) {
          if (descriptor.argumentLayouts().get(i) instanceof ValueLayout &&
              "IJDP".indexOf(kind(descriptor.argumentLayouts().get(i))) < 0)
            throw new IllegalArgumentException("Variadic arguments must be promoted");
        }
      }
    }
    if ((seen & 3) == 3 || descriptor.argumentLayouts().size() > 32)
      throw new IllegalArgumentException("Unsupported native call shape");
    StringBuilder result = new StringBuilder();
    result.append(descriptor.returnLayout().isPresent() ? DoppioNativeCall.shape(descriptor.returnLayout().get()) : "V");
    int i=0;
    for (MemoryLayout layout : descriptor.argumentLayouts()) {
      if (i++==variadic) result.append(':');
      result.append(DoppioNativeCall.shape(layout));
    }
    if (i==variadic) result.append(':');
    return result.toString();
  }

  public MemorySegment upcallStub(MethodHandle target, FunctionDescriptor descriptor, Arena arena, Option... options) {
    String abi = signature(descriptor, options);
    if (DoppioNativeCall.pointerFields(abi)!=0)
      throw new IllegalArgumentException("Embedded callback address");
    if (options.length != 0) throw new IllegalArgumentException("Downcall options cannot be used for callbacks");
    if (!target.type().equals(descriptor.toMethodType())) throw new IllegalArgumentException("Wrong callback type");
    java.lang.reflect.Executable executable=null;
    try {
      executable=MethodHandles.reflectAs(java.lang.reflect.Executable.class,target);
    } catch (IllegalArgumentException | ClassCastException indirect) {
      // An adapter need not expose a member with an exception table.
    }
    if (executable!=null && executable.getExceptionTypes().length!=0)
      throw new IllegalArgumentException("Callback target declares exceptions");
    DoppioSegment stub = (DoppioSegment)arena.allocate(0);
    stub.function = new Function(null, abi, target.asFixedArity());
    stub.function.callbackType=descriptor;
    return stub;
  }

  public MethodHandle downcallHandle(MemorySegment symbol, FunctionDescriptor descriptor, Option... options) {
    validate((DoppioSegment)symbol, signature(descriptor, options));
    return downcallHandle(descriptor, options).bindTo(symbol);
  }

  public MethodHandle downcallHandle(FunctionDescriptor descriptor, Option... options) {
    String abi = signature(descriptor, options);
    try {
      DoppioOption capture = null;
      for (Option option : options) if (((DoppioOption)option).kind == 0) capture = (DoppioOption)option;
      if (DoppioNativeCall.extended(abi)) {
        boolean heap=false;
        for (Option option : options) {
          DoppioOption setting=(DoppioOption)option;
          if (setting.kind==1) heap=setting.value!=0;
        }
        return new DoppioNativeCall(abi,descriptor,capture,heap).handle();
      }
      MethodHandle adapter = capture == null ?
          MethodHandles.publicLookup().findStatic(DoppioLinker.class, "invoke",
              MethodType.methodType(Object.class, String.class, MemorySegment.class, Object[].class)) :
          MethodHandles.publicLookup().findStatic(DoppioLinker.class, "invokeCaptured",
              MethodType.methodType(Object.class, boolean.class, String.class, MemorySegment.class,
                  MemorySegment.class, Object[].class));
      if (capture != null) adapter = MethodHandles.insertArguments(adapter,0,capture.value != 0);
      MethodType type = descriptor.toMethodType();
      return adapter.bindTo(abi).asCollector(Object[].class, type.parameterCount())
          .asType(capture == null ? type.insertParameterTypes(0, MemorySegment.class) :
              type.insertParameterTypes(0,MemorySegment.class,MemorySegment.class));
    } catch (ReflectiveOperationException e) {
      throw new AssertionError(e);
    }
  }

  static Function validate(DoppioSegment symbol, String abi) {
    symbol.arena.check();
    Function function = symbol.function;
    if (function == null || !function.signature.equals(abi))
      throw new IllegalArgumentException("Unknown symbol or incompatible signature");
    return function;
  }

  // Transport the raw bits of every scalar, including negative zero and
  // integers outside the precise range of JavaScript Number.
  static long bits(char type, Object value) {
    switch (type) {
      case 'Z': return (boolean)value ? 1 : 0;
      case 'C': return (char)value;
      case 'F': return Float.floatToRawIntBits((float)value);
      case 'D': return Double.doubleToRawLongBits((double)value);
      default: return ((Number)value).longValue();
    }
  }

  static Object scalar(char type, long value) {
    switch (type) {
      case 'Z': return value != 0;
      case 'B': return (byte)value;
      case 'C': return (char)value;
      case 'S': return (short)value;
      case 'I': return (int)value;
      case 'J': return value;
      case 'F': return Float.intBitsToFloat((int)value);
      case 'D': return Double.longBitsToDouble(value);
      default: throw new IllegalArgumentException();
    }
  }

  public static Object invokeCaptured(boolean errno, String abi, MemorySegment address,
                                      MemorySegment state, Object[] arguments) {
    DoppioArena scope = ((DoppioSegment)state).arena;
    scope.acquire();
    try {
      ((DoppioSegment)state).check(0,4,4,true);
      int[] capture = errno ? new int[1] : null;
      Object result = invoke0(abi,address,arguments,capture);
      if (errno) state.set(ValueLayout.JAVA_INT,0,capture[0]);
      return result;
    } finally {
      scope.release();
    }
  }

  public static Object invoke(String abi, MemorySegment address, Object[] arguments) {
    return invoke0(abi,address,arguments,null);
  }

  private static Object invoke0(String abi, MemorySegment address, Object[] arguments, int[] state) {
    DoppioSegment symbol = (DoppioSegment)address;
    Function function = validate(symbol, abi);
    if (abi.length() != arguments.length + 1) throw new IllegalArgumentException("Wrong argument count");
    long[] words = new long[arguments.length];
    for (int i = 0; i < words.length; i++) words[i] = bits(abi.charAt(i + 1), arguments[i]);
    if (function.library != null) {
      symbol.arena.acquire();
      try {
        long result = nativeCall0(function.library, function.name, abi, words, state);
        return abi.charAt(0) == 'V' ? null : scalar(abi.charAt(0), result);
      } finally {
        symbol.arena.release();
      }
    }
    if (function.target != null) {
      // Keep the arena alive across reentrant calls, without holding its monitor
      // while arbitrary guest code runs in the callback.
      symbol.arena.acquire();
      try { return symbol.upcall0(abi, words); }
      finally { symbol.arena.release(); }
    }
    return scalar(abi.charAt(0), call0(function.name, words));
  }

  static Object dispatch(DoppioSegment symbol, long[] words) throws Throwable {
    symbol.arena.check();
    Function function = symbol.function;
    Object[] arguments = new Object[words.length];
    for (int i = 0; i < words.length; i++) arguments[i] = scalar(function.signature.charAt(i + 1), words[i]);
    return function.target.invokeWithArguments(arguments);
  }

  static SymbolLookup library(String name, DoppioArena scope) {
    Object token = new Object();
    scope.acquire();
    try {
      open0(token, name);
      // Keep the cleanup token independent of the auto arena's reachability.
      scope.onClose(() -> close0(token));
    } finally {
      scope.release();
    }
    Map<String, MemorySegment> exports = new HashMap<>();
    return symbol -> {
      Objects.requireNonNull(symbol);
      scope.check();
      synchronized (exports) {
        MemorySegment cached = exports.get(symbol);
        if (cached != null) return Optional.of(cached);
        String abi = find0(token, symbol);
        if (abi == null) return Optional.empty();
        DoppioSegment address = (DoppioSegment)scope.allocate(0);
        address.function = new Function(symbol, abi, null, token);
        exports.put(symbol, address);
        return Optional.of(address);
      }
    };
  }

  public static Object invokeNative(Object adapter, MemorySegment address, Object[] arguments) throws Throwable {
    return ((DoppioNativeCall)adapter).invoke((DoppioSegment)address,arguments);
  }
  static long callNative(Function f,long[] words,MemorySegment[] views,int[] state) {
    return extended0(f.library,f.name,f.signature,words,views,state);
  }
  private static native long extended0(Object token,String name,String abi,long[] words,MemorySegment[] views,int[] state);

  private static native void open0(Object token, String name);
  private static native void close0(Object token);
  private static native String find0(Object token, String name);
  private static native long nativeCall0(Object token, String name, String abi, long[] words, int[] state);
  private static native String signature0(String name);
  private static native long call0(String name, long[] words);
}
