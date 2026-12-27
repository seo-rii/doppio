package java.lang.foreign;

import java.lang.invoke.*;
import java.nio.ByteOrder;
import java.util.*;
import static java.lang.foreign.ValueLayout.*;

/** Scalar calls to fixed WebAssembly exports and arena-owned guest callbacks.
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
    final MethodHandle target;
    Function(String name, String signature, MethodHandle target) {
      this.name = name;
      this.signature = signature;
      this.target = target;
    }
  }

  private static char kind(MemoryLayout layout) {
    if (layout instanceof ValueLayout && layout.byteAlignment() == layout.byteSize()
        && ((ValueLayout)layout).order() == ByteOrder.nativeOrder()) {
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
    for (Option option : options) Objects.requireNonNull(option);
    if (options.length != 0 || descriptor.argumentLayouts().size() > 32)
      throw new IllegalArgumentException("Unsupported WebAssembly call shape");
    StringBuilder result = new StringBuilder();
    result.append(descriptor.returnLayout().isPresent() ? kind(descriptor.returnLayout().get()) : 'V');
    for (MemoryLayout layout : descriptor.argumentLayouts()) result.append(kind(layout));
    return result.toString();
  }

  public MemorySegment upcallStub(MethodHandle target, FunctionDescriptor descriptor, Arena arena, Option... options) {
    String abi = signature(descriptor, options);
    if (!target.type().equals(descriptor.toMethodType())) throw new IllegalArgumentException("Wrong callback type");
    DoppioSegment stub = (DoppioSegment)arena.allocate(0);
    stub.function = new Function(null, abi, target.asFixedArity());
    return stub;
  }

  public MethodHandle downcallHandle(MemorySegment symbol, FunctionDescriptor descriptor, Option... options) {
    validate((DoppioSegment)symbol, signature(descriptor, options));
    return downcallHandle(descriptor, options).bindTo(symbol);
  }

  public MethodHandle downcallHandle(FunctionDescriptor descriptor, Option... options) {
    String abi = signature(descriptor, options);
    try {
      MethodHandle adapter = MethodHandles.publicLookup().findStatic(DoppioLinker.class, "invoke",
          MethodType.methodType(Object.class, String.class, MemorySegment.class, Object[].class));
      MethodType type = descriptor.toMethodType();
      return adapter.bindTo(abi).asCollector(Object[].class, type.parameterCount())
          .asType(type.insertParameterTypes(0, MemorySegment.class));
    } catch (ReflectiveOperationException e) {
      throw new AssertionError(e);
    }
  }

  private static Function validate(DoppioSegment symbol, String abi) {
    symbol.arena.check();
    Function function = symbol.function;
    if (function == null || !function.signature.equals(abi))
      throw new IllegalArgumentException("Unknown symbol or incompatible signature");
    return function;
  }

  // Transport the raw bits of every scalar, including negative zero and
  // integers outside the precise range of JavaScript Number.
  private static long bits(char type, Object value) {
    switch (type) {
      case 'Z': return (boolean)value ? 1 : 0;
      case 'C': return (char)value;
      case 'F': return Float.floatToRawIntBits((float)value);
      case 'D': return Double.doubleToRawLongBits((double)value);
      default: return ((Number)value).longValue();
    }
  }

  private static Object scalar(char type, long value) {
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

  public static Object invoke(String abi, MemorySegment address, Object[] arguments) {
    DoppioSegment symbol = (DoppioSegment)address;
    Function function = validate(symbol, abi);
    if (abi.length() != arguments.length + 1) throw new IllegalArgumentException("Wrong argument count");
    long[] words = new long[arguments.length];
    for (int i = 0; i < words.length; i++) words[i] = bits(abi.charAt(i + 1), arguments[i]);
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

  private static native String signature0(String name);
  private static native long call0(String name, long[] words);
}
