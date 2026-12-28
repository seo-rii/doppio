package classes.modern_test;

import java.io.*;
import java.lang.instrument.ClassFileTransformer;
import java.lang.reflect.*;
import java.math.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import javax.xml.crypto.NodeSetData;

public class CoreDeclarations {
  static class Child extends Process {
    public InputStream getInputStream() { return new ByteArrayInputStream(new byte[]{65}); }
    public InputStream getErrorStream() { return new ByteArrayInputStream(new byte[]{66}); }
    public OutputStream getOutputStream() { return new ByteArrayOutputStream(); }
    public int waitFor() { return 42; }
    public int exitValue() { return 42; }
    public void destroy() {}
  }
  public interface Answer {
    default int answer(int i) { return i + 1; }
  }

  public static void main(String[] args) throws Throwable {
    StringBuilder a = new StringBuilder("abc");
    StringBuffer b = new StringBuffer("b");
    System.out.println(a.compareTo(new StringBuilder("acd")) + "|" + b.compareTo(new StringBuffer("a")));
    System.out.println(new IndexOutOfBoundsException(42).getMessage() + "|" +
        new IndexOutOfBoundsException(-100000000000L).getMessage() + "|" +
        new MalformedParameterizedTypeException("bad").getMessage());
    StackTraceElement m = new StackTraceElement("loader","module","1.2","p.C","f","C.java",42);
    System.out.println(m + "|" + m.getClassLoaderName() + "|" + m.getModuleName() + "|" + m.getModuleVersion() +
        "|" + m.equals(new StackTraceElement("p.C","f","C.java",42)) + "|" + m.hashCode());
    System.out.println(new StackTraceElement("app",null,null,"C","g",null,-2));
    Child child = new Child();
    System.out.println(child.inputReader(StandardCharsets.UTF_8).read() + "|" + child.errorReader().read() +
        "|" + (child.outputWriter() == child.outputWriter()));
    try { child.inputReader(StandardCharsets.UTF_16); throw new AssertionError(); }
    catch (IllegalStateException ok) { System.out.println("charset locked"); }
    System.out.println(ProcessBuilder.startPipeline(List.of()).size() + "|" + ProcessBuilder.Redirect.DISCARD.type());
    Thread.sleep(Duration.ofNanos(-2));
    System.out.println(new Thread(null, () -> {}, "worker",0L,false).getName());
    System.out.println(new ClassFileTransformer() {}.transform(null,null,null,null,null,null) == null);
    NodeSetData<Integer> data = () -> Arrays.asList(1,2,3).iterator();
    List<Integer> seen = new ArrayList<>();
    data.forEach(seen::add);
    System.out.println(seen + "|" + data.spliterator().estimateSize());
    System.out.println(java.lang.invoke.MethodType.methodType(void.class).lastParameterType());
    BigInteger n = BigInteger.TWO.pow(120).add(BigInteger.valueOf(327));
    System.out.println(Arrays.toString(n.sqrtAndRemainder()) + "|" + n.sqrt().parallelMultiply(BigInteger.TWO));
    byte[] array = {0,-1,42,0};
    System.out.println(new BigInteger(array,1,2) + "|" + new BigInteger(1,array,1,2));
    System.out.println(BigDecimal.TWO.sqrt(MathContext.DECIMAL128));
    for (String text : new String[]{"2.25","6.25","1E-51","9999","0.00","1.4400000","4.9406564E-324"}) {
      BigDecimal value = new BigDecimal(text);
      StringJoiner out = new StringJoiner("|");
      for (RoundingMode mode : RoundingMode.values()) {
        try { out.add(value.sqrt(new MathContext(1,mode)).toString()); }
        catch (ArithmeticException ex) { out.add("inexact"); }
      }
      System.out.println(out);
    }
    System.out.println(new BigDecimal("0.0400").sqrt(MathContext.UNLIMITED));
    Answer answer = (Answer)Proxy.newProxyInstance(Answer.class.getClassLoader(),new Class<?>[]{Answer.class},
        (proxy,method,values) -> InvocationHandler.invokeDefault(proxy,method,values));
    System.out.println(answer.answer(41));
  }
}
