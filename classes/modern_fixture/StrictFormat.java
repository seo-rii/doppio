package classes.modern_test;

import java.text.*;
import java.util.*;

public class StrictFormat {
  public static void main(String[] args) {
    NumberFormat f = NumberFormat.getNumberInstance(Locale.US);
    System.out.println(f.isStrict());
    f.setStrict(true);
    System.out.println(f.isStrict());
    for (String value : new String[]{"1234","1,234","1,23","12,34,567","12,345.67","1.2x","1234,567",",123","1,,234","1,234,","-1,000","1234.5.6"}) {
      ParsePosition p = new ParsePosition(0);
      Number number = f.parse(value,p);
      System.out.println(value + "|" + number + "|" + p.getIndex() + "|" + p.getErrorIndex());
    }
    NumberFormat compact = NumberFormat.getCompactNumberInstance(Locale.US,NumberFormat.Style.SHORT);
    compact.setStrict(true);
    System.out.println(compact.isStrict() + "|" + compact.parse("2K",new ParsePosition(0)) + "|" +
        compact.parse("2K!",new ParsePosition(0)));
    try { new ChoiceFormat("0#zero").isStrict(); throw new AssertionError(); }
    catch (UnsupportedOperationException ok) { System.out.println("choice"); }
    StackWalker w = StackWalker.getInstance(StackWalker.Option.DROP_METHOD_INFO);
    w.walk(s -> {
      StackWalker.StackFrame frame = s.findFirst().orElseThrow();
      System.out.println(frame.getClassName());
      try { frame.getMethodName(); throw new AssertionError(); }
      catch (UnsupportedOperationException ok) { System.out.println("dropped"); }
      return 1;
    });
  }
}
