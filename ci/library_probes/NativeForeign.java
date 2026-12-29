package probes;

import java.lang.foreign.*;
import java.lang.invoke.MethodHandle;
import java.nio.file.Path;
import static java.lang.foreign.ValueLayout.*;

public final class NativeForeign {
  public static void main(String[] args) throws Throwable {
    Path path = Path.of(args[0]);
    if (args.length == 2) {
      try (Arena arena = Arena.ofConfined()) {
        if (args[1].equals("denied")) {
          SymbolLookup.libraryLookup(path, arena);
        } else {
          SymbolLookup symbols = SymbolLookup.libraryLookup("doppio_scalar", arena);
          if (symbols.find("doppio_unlisted").isPresent()) throw new AssertionError();
          Linker.nativeLinker().downcallHandle(symbols.findOrThrow("doppio_adjust"),
              FunctionDescriptor.of(JAVA_DOUBLE, JAVA_INT));
        }
        throw new AssertionError();
      } catch (IllegalArgumentException expected) {
        System.out.println("denied");
      }
      return;
    }
    Linker linker = Linker.nativeLinker();
    MethodHandle adjust;
    try (Arena arena = Arena.ofConfined()) {
      SymbolLookup symbols = SymbolLookup.libraryLookup(path, arena);
      if (symbols.find("doppio_missing").isPresent()) throw new AssertionError();
      adjust = linker.downcallHandle(symbols.findOrThrow("doppio_adjust"),
          FunctionDescriptor.of(JAVA_LONG, JAVA_LONG, JAVA_INT));
      long big = (long)adjust.invokeExact(9007199254740993L, -2);
      System.out.println("wide=" + big);
      var mix = linker.downcallHandle(symbols.findOrThrow("doppio_mix"),
          FunctionDescriptor.of(JAVA_DOUBLE, JAVA_FLOAT, JAVA_DOUBLE));
      System.out.println("real=" + (double)mix.invokeExact(1.5f,-0.0) + "|" + (double)mix.invokeExact(-1.25f,2.5));
      var narrow = linker.downcallHandle(symbols.findOrThrow("doppio_narrow"),
          FunctionDescriptor.of(JAVA_SHORT,JAVA_CHAR,JAVA_SHORT,JAVA_BYTE,JAVA_BOOLEAN));
      System.out.println("short=" + (short)narrow.invokeExact('A',(short)-101,(byte)-3,true));
      MemorySegment state = arena.allocate(Linker.Option.captureStateLayout());
      MethodHandle record = linker.downcallHandle(symbols.findOrThrow("doppio_set_error"),
          FunctionDescriptor.ofVoid(JAVA_INT), Linker.Option.captureCallState("errno"));
      record.invokeExact(state,123);
      System.out.println("errno=" + state.get(JAVA_INT,0));
      try (Arena second = Arena.ofConfined()) {
        SymbolLookup other = SymbolLookup.libraryLookup(path.toString(), second);
        var read = linker.downcallHandle(other.findOrThrow("doppio_read"), FunctionDescriptor.of(JAVA_INT));
        System.out.println("shared=" + (int)read.invokeExact());
      }
      if ((long)adjust.invokeExact(1L,2) != 3) throw new AssertionError();
    }
    try {
      long result = (long)adjust.invokeExact(0L,0);
      throw new AssertionError(result);
    } catch (IllegalStateException expected) {
      System.out.println("closed");
    }
  }
}
