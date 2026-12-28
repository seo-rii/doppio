package classes.modern_test;

import java.io.Console;
import java.io.Flushable;
import java.io.PrintWriter;
import java.io.Reader;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;

public final class ConsoleContracts {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    if (args.length > 0) {
      Console console = System.console();
      check(console != null && System.console() == console);
      check(console.charset().equals(StandardCharsets.UTF_8));
      check(console.writer() == console.writer() && console.reader() == console.reader());
      check(console.format("legacy=%s%n", "ok") == console);
      check(console.printf("percent=%% %d%n", 21) == console);
      check("line".equals(console.readLine("input %d> ", 21)));
      char[] sample = console.readPassword("echo %s> ", "off");
      check(java.util.Arrays.equals(sample, new char[]{'a', 'b'}));
      console.flush();
      System.out.println("terminal=ok");
      return;
    }
    check(Object.class.getModifiers() == Modifier.PUBLIC);
    check(String.class.getModifiers() == (Modifier.PUBLIC | Modifier.FINAL));
    check(Console.class.getModifiers() == Modifier.PUBLIC);
    check(Console.class.getConstructors().length == 0);
    check(Console.class.getDeclaredConstructor().getModifiers() == 0);
    check(Flushable.class.isAssignableFrom(Console.class));
    System.out.println("console|public|package-constructor|flushable");
    check(Console.class.getMethod("reader").getReturnType() == Reader.class);
    check(Console.class.getMethod("writer").getReturnType() == PrintWriter.class);
    check(Console.class.getMethod("charset").getReturnType() == Charset.class);
    for (String name : new String[]{"format", "printf", "readLine", "readPassword"}) {
      Method m = Console.class.getMethod(name, String.class, Object[].class);
      check(m.isVarArgs() && m.getModifiers() == 0x81);
    }
    System.out.println("legacy|reader|writer|charset|varargs");
    check(System.console() == null);
    check(System.console() == null);
    System.out.println("redirected|no-console|stdout");
  }
}
