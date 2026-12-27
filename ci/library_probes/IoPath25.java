package classes.modern_test;

import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.nio.file.Path;
import java.util.List;

public final class IoPath25 {
  private static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  private static final class Letters implements CharSequence {
    private final String value;
    Letters(String value) { this.value = value; }
    public int length() { return value.length(); }
    public char charAt(int index) { return value.charAt(index); }
    public CharSequence subSequence(int start, int end) { return value.subSequence(start,end); }
  }

  public static void main(String[] args) throws Exception {
    try { Reader.of(null); throw new AssertionError("null source"); } catch (NullPointerException expected) {}
    StringBuilder live = new StringBuilder("abc");
    Reader input = Reader.of(live);
    check(input.ready() && input.markSupported(), "ready");
    check(input.read()=='a', "first");
    input.mark(0);
    live.setCharAt(1,'B');
    check(input.read()=='B' && input.skip(-1)==-1, "live sequence");
    input.reset();
    check(input.readAllAsString().equals("Bc"), "remaining");
    check(input.ready() && input.skip(-1)==0 && input.read()==-1, "EOF");
    live.append("ef");
    check(input.read()=='e' && input.skip(-100)==-4, "append");
    input.close();
    input.close();
    try { input.readAllLines(); throw new AssertionError("closed lines"); } catch (IOException expected) {}
    try { input.mark(-1); throw new AssertionError("negative mark"); } catch (IllegalArgumentException expected) {}
    try { input.read(new char[1],-1,1); throw new AssertionError("closed range"); } catch (IOException expected) {}

    Letters letters = new Letters("a\ud83d\ude03b");
    char[] data = new char[5];
    letters.getChars(1,3,data,1);
    check(new String(data,1,2).equals("\ud83d\ude03"), "UTF-16 range");
    letters.getChars(0,0,data,data.length);
    try { letters.getChars(0,5,data,0); throw new AssertionError("source bounds"); } catch (IndexOutOfBoundsException expected) {}
    try { letters.getChars(1,3,data,4); throw new AssertionError("target bounds"); } catch (IndexOutOfBoundsException expected) {}
    Reader custom = Reader.of(letters);
    check(custom.read(data,1,4)==4 && data[1]=='a' && data[4]=='b', "bulk");
    check(custom.read(data,5,0)==0 && custom.read(data,0,1)==-1, "bulk EOF");
    custom.reset();
    check(custom.readAllAsString().length()==4, "initial mark");

    String lines = "a\r\n\r\nb\rc\n";
    for (Reader reader : new Reader[]{Reader.of(lines), new StringReader(lines)}) {
      List<String> all = reader.readAllLines();
      check(all.equals(List.of("a","","b","c")) && reader.readAllLines().isEmpty(), "line boundaries");
      try { all.add("x"); throw new AssertionError("mutable lines"); } catch (UnsupportedOperationException expected) {}
    }
    Reader broken = new Reader() {
      public int read(char[] c,int off,int len) throws IOException { throw new IOException("read failed"); }
      public void close() {}
    };
    try { broken.readAllAsString(); throw new AssertionError("I/O failure"); }
    catch (IOException expected) { check(expected.getMessage().equals("read failed"), "exception"); }
    check(new StringReader("end").readAllAsString().equals("end"), "ordinary reader");
    check(Reader.nullReader().readAllAsString().isEmpty(), "empty reader");

    Path base = Path.of("base");
    check(base.resolve("a","b","c").equals(Path.of("base/a/b/c")), "string chain");
    check(base.resolve(Path.of("a"),Path.of("/b"),Path.of("c")).equals(Path.of("/b/c")), "absolute reset");
    check(base.resolve("a",new String[0]).equals(base.resolve("a")), "empty tail");
    try { base.resolve("a",(String[])null); throw new AssertionError("null tail"); }
    catch (NullPointerException expected) {}
    System.out.println("IO25|live reader|lines|getChars|variadic paths");
  }
}
