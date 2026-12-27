package classes.modern_test;

import java.io.*;
import java.net.URI;
import java.nio.CharBuffer;
import java.nio.ReadOnlyBufferException;
import java.nio.file.*;
import java.util.Iterator;
import java.util.NoSuchElementException;

public final class IoPathContracts {
  static void check(boolean ok, String label) {
    if (!ok) throw new AssertionError(label);
  }

  // Implement only the abstract surface: delegating the String overloads
  // would allow a concrete file provider to mask missing interface defaults.
  static final class SimplePath implements Path {
    final Path path;
    int registrations;

    SimplePath(String text) { path = Path.of(text); }
    public String toString() { return path.toString(); }
    public FileSystem getFileSystem() { return path.getFileSystem(); }
    public boolean isAbsolute() { return path.isAbsolute(); }
    public Path getRoot() { return path.getRoot(); }
    public Path getFileName() { return path.getFileName(); }
    public Path getParent() { return path.getParent(); }
    public int getNameCount() { return path.getNameCount(); }
    public Path getName(int i) { return path.getName(i); }
    public Path subpath(int start, int end) { return path.subpath(start,end); }
    public boolean startsWith(Path p) { return path.startsWith(p); }
    public boolean endsWith(Path p) { return path.endsWith(p); }
    public Path normalize() { return path.normalize(); }
    public Path resolve(Path p) { return path.resolve(p); }
    public Path relativize(Path p) { return path.relativize(p); }
    public URI toUri() { return path.toUri(); }
    public Path toAbsolutePath() { return path.toAbsolutePath(); }
    public Path toRealPath(LinkOption... options) throws IOException { return path.toRealPath(options); }
    public int compareTo(Path p) { return path.compareTo(p); }
    public WatchKey register(WatchService watcher, WatchEvent.Kind<?>[] events,
        WatchEvent.Modifier... modifiers) {
      check(events.length==1 && events[0]==StandardWatchEventKinds.ENTRY_CREATE, "event");
      check(modifiers.length==0, "modifiers");
      registrations++;
      return null;
    }
  }

  static void paths() throws Exception {
    SimplePath p = new SimplePath("base/leaf");
    check(p.startsWith("base") && p.endsWith("leaf"), "name tests");
    check(p.resolve("z").equals(Path.of("base","leaf","z")), "resolve");
    check(p.resolveSibling("s").equals(Path.of("base","s")), "sibling");
    check(p.resolveSibling(Path.of("/absolute")).equals(Path.of("/absolute")), "absolute");
    check(new SimplePath("leaf").resolveSibling("s").equals(Path.of("s")), "no parent");
    try {
      new SimplePath("leaf").resolveSibling((Path)null);
      throw new AssertionError("null sibling");
    } catch (NullPointerException expected) {}
    Iterator<Path> it = p.iterator();
    check(it.next().equals(Path.of("base")) && it.next().equals(Path.of("leaf")) && !it.hasNext(), "iterator");
    try { it.next(); throw new AssertionError("exhausted"); } catch (NoSuchElementException expected) {}
    check(p.toFile().equals(new File("base/leaf")), "file");
    p.register(null,StandardWatchEventKinds.ENTRY_CREATE);
    check(p.registrations==1, "register delegation");

    Path dir = Files.createTempDirectory("io-path-"), a = dir.resolve("a"), b = dir.resolve("b");
    try {
      Files.writeString(a,"hello\r\nworld");
      Files.writeString(b,Files.readString(a));
      check(Files.mismatch(a,b)==-1 && Files.readAllLines(b).size()==2, "files");
      Files.writeString(b,"help");
      check(Files.mismatch(a,b)==3, "different files");
    } finally {
      Files.deleteIfExists(a); Files.deleteIfExists(b); Files.deleteIfExists(dir);
    }
  }

  static void streams() throws Exception {
    InputStream input = new InputStream() {
      int value;
      public int read() { return value<8 ? value++ : -1; }
    };
    byte[] target = new byte[5];
    check(input.readNBytes(target,1,3)==3 && target[3]==2, "readNBytes");
    input.skipNBytes(2);
    ByteArrayOutputStream output = new ByteArrayOutputStream();
    check(input.transferTo(output)==3 && output.toByteArray()[2]==7, "byte transfer");
    try { input.skipNBytes(1); throw new AssertionError("short skip"); } catch (EOFException expected) {}
    check(InputStream.nullInputStream().readAllBytes().length==0, "empty");
    OutputStream sink = OutputStream.nullOutputStream();
    sink.write(target);
    sink.close();
    try { sink.write(1); throw new AssertionError("closed output"); } catch (IOException expected) {}

    Reader reader = new StringReader("abCD");
    try {
      reader.read(CharBuffer.wrap("x"));
      throw new AssertionError("read-only target");
    } catch (ReadOnlyBufferException expected) {}
    char[] storage = new char[4];
    CharBuffer part = CharBuffer.wrap(storage,1,2).slice();
    check(reader.read(part)==2 && storage[1]=='a' && storage[2]=='b' && part.position()==2, "char destination");
    StringWriter text = new StringWriter();
    check(reader.transferTo(text)==2 && text.toString().equals("CD"), "char transfer");
    check(Reader.nullReader().read()==-1, "empty reader");
    Writer writer = Writer.nullWriter();
    writer.append("discard");
    writer.close();
    try { writer.write('!'); throw new AssertionError("closed writer"); } catch (IOException expected) {}
  }

  public static void main(String[] args) throws Exception {
    paths();
    streams();
    System.out.println("IO|bytes|characters|path defaults|files");
  }
}
