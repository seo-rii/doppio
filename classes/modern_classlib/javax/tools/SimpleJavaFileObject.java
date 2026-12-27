package javax.tools;

import java.io.*;
import java.net.URI;
import java.nio.CharBuffer;
import java.util.Objects;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.NestingKind;

public class SimpleJavaFileObject implements JavaFileObject {
  protected final URI uri;
  protected final Kind kind;

  protected SimpleJavaFileObject(URI uri, Kind kind) {
    this.uri = Objects.requireNonNull(uri);
    this.kind = Objects.requireNonNull(kind);
    if (uri.getPath() == null) throw new IllegalArgumentException("URI must have a path: " + uri);
  }

  @Override public URI toUri() { return uri; }
  @Override public String getName() { return toUri().getPath(); }
  @Override public InputStream openInputStream() throws IOException { throw new UnsupportedOperationException(); }
  @Override public OutputStream openOutputStream() throws IOException { throw new UnsupportedOperationException(); }

  @Override public Reader openReader(boolean ignoreErrors) throws IOException {
    CharSequence source = getCharContent(ignoreErrors);
    if (source == null) throw new UnsupportedOperationException();
    if (source instanceof CharBuffer && ((CharBuffer) source).hasArray()) {
      return new CharArrayReader(((CharBuffer) source).array());
    }
    return new StringReader(source.toString());
  }

  @Override public CharSequence getCharContent(boolean ignoreErrors) throws IOException {
    throw new UnsupportedOperationException();
  }

  @Override public Writer openWriter() throws IOException { return new OutputStreamWriter(openOutputStream()); }
  @Override public long getLastModified() { return 0; }
  @Override public boolean delete() { return false; }
  @Override public Kind getKind() { return kind; }

  @Override public boolean isNameCompatible(String name, Kind expected) {
    String base = name + expected.extension;
    String path = toUri().getPath();
    return getKind() == expected && (path.equals(base) || path.endsWith("/" + base));
  }

  @Override public NestingKind getNestingKind() { return null; }
  @Override public Modifier getAccessLevel() { return null; }
  @Override public String toString() { return getClass().getName() + "[" + toUri() + "]"; }

  public static JavaFileObject forSource(URI uri, String content) {
    return new SimpleJavaFileObject(uri, Kind.SOURCE) {
      @Override public CharSequence getCharContent(boolean ignoreErrors) { return content; }
    };
  }
}
