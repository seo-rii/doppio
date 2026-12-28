package classes.modern_test;

import java.io.Console;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.MissingFormatArgumentException;

public final class ConsoleLocale {
  private static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    if (args.length > 0) {
      Console console = System.console();
      check(console != null && console.isTerminal() && console.charset().equals(StandardCharsets.UTF_8));
      check(console.format(Locale.GERMANY, "decimal=%.1f%n", 12.5) == console);
      check(console.printf(Locale.US, "decimal=%.1f %%%% %s%n", 12.5, "x") == console);
      check(console.printf((Locale)null, "decimal=%.1f%n", 12.5) == console);
      try { console.format(Locale.US, "%d"); throw new AssertionError(); }
      catch (MissingFormatArgumentException expected) {}
      check("line".equals(console.readLine(Locale.GERMANY, "input %.1f %s> ", 1.5, "99%")));
      char[] sample = console.readPassword(Locale.US, "echo %.1f %%> ", 2.5);
      check(java.util.Arrays.equals(sample, new char[]{'a', 'b'}));
      console.flush();
      System.out.println("terminal=ok");
      return;
    }
    Class<?>[] params = {Locale.class, String.class, Object[].class};
    for (String name : new String[]{"format", "printf", "readLine", "readPassword"}) {
      Method m = Console.class.getMethod(name, params);
      check(m.isVarArgs() && m.getModifiers() == 0x81);
      Class<?> expected = name.equals("readLine") ? String.class :
          name.equals("readPassword") ? char[].class : Console.class;
      check(m.getReturnType() == expected);
    }
    System.out.println("locale|format|printf|readLine|readPassword");
    Method terminal = Console.class.getMethod("isTerminal");
    check(terminal.getModifiers() == 1 && terminal.getReturnType() == boolean.class);
    check(System.console() == null);
    System.out.println("redirected|terminal-signature|no-console");
  }
}
