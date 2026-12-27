package java.io;

import java.nio.CharBuffer;
import java.nio.ReadOnlyBufferException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public abstract class Reader implements Readable, Closeable {
  private static final int TRANSFER_BUFFER_SIZE = 8192;
  private static final int MAX_SKIP_BUFFER_SIZE = 8192;

  protected Object lock;

  protected Reader() {
    lock = this;
  }

  protected Reader(Object lock) {
    if (lock == null) {
      throw new NullPointerException();
    }
    this.lock = lock;
  }

  public int read(CharBuffer target) throws IOException {
    if (target.isReadOnly()) throw new ReadOnlyBufferException();
    int len = target.remaining();
    if (target.hasArray()) {
      int position = target.position();
      int count = read(target.array(), target.arrayOffset() + position, len);
      if (count > 0) ((java.nio.Buffer)target).position(position + count);
      return count;
    }
    char[] cbuf = new char[len];
    int count = read(cbuf, 0, len);
    if (count > 0) {
      target.put(cbuf, 0, count);
    }
    return count;
  }

  public int read() throws IOException {
    char[] cbuf = new char[1];
    int count = read(cbuf, 0, 1);
    if (count == -1) {
      return -1;
    }
    return cbuf[0];
  }

  public int read(char[] cbuf) throws IOException {
    validateBufferBounds(cbuf, 0, cbuf.length);
    return read(cbuf, 0, cbuf.length);
  }

  public abstract int read(char[] cbuf, int off, int len) throws IOException;

  public long skip(long n) throws IOException {
    if (n < 0) {
      throw new IllegalArgumentException("skip value is negative");
    }
    synchronized (lock) {
      long remaining = n;
      int bufferSize = (int) Math.min(MAX_SKIP_BUFFER_SIZE, remaining);
      char[] buffer = new char[bufferSize];
      while (remaining > 0) {
        int count = read(buffer, 0, (int) Math.min(buffer.length, remaining));
        if (count < 0) {
          break;
        }
        remaining -= count;
      }
      return n - remaining;
    }
  }

  public boolean ready() throws IOException {
    return false;
  }

  public boolean markSupported() {
    return false;
  }

  public void mark(int readAheadLimit) throws IOException {
    throw new IOException("mark() not supported");
  }

  public void reset() throws IOException {
    throw new IOException("reset() not supported");
  }

  public long transferTo(Writer out) throws IOException {
    if (out == null) {
      throw new NullPointerException();
    }
    long transferred = 0;
    char[] buffer = new char[TRANSFER_BUFFER_SIZE];
    int count;
    while ((count = read(buffer, 0, buffer.length)) >= 0) {
      out.write(buffer, 0, count);
      transferred += count;
    }
    return transferred;
  }

  public abstract void close() throws IOException;

  public static Reader nullReader() {
    return new Reader() {
      private boolean closed;

      public int read() throws IOException {
        ensureOpen();
        return -1;
      }

      public int read(char[] cbuf, int off, int len) throws IOException {
        validateBufferBounds(cbuf, off, len);
        ensureOpen();
        return len == 0 ? 0 : -1;
      }

      public boolean ready() throws IOException {
        ensureOpen();
        return false;
      }

      public long skip(long n) throws IOException {
        ensureOpen();
        return 0;
      }

      public void close() throws IOException {
        closed = true;
      }

      private void ensureOpen() throws IOException {
        if (closed) {
          throw new IOException("Stream closed");
        }
      }
    };
  }

  private String remainingText() throws IOException {
    StringBuilder text = new StringBuilder();
    char[] chunk = new char[TRANSFER_BUFFER_SIZE];
    int length;
    while ((length = read(chunk, 0, chunk.length)) != -1) text.append(chunk, 0, length);
    return text.toString();
  }

  public String readAllAsString() throws IOException {
    return remainingText();
  }

  public List<String> readAllLines() throws IOException {
    return linesOf(remainingText());
  }

  private static List<String> linesOf(String text) {
    List<String> lines = new ArrayList<>();
    int start = 0;
    for (int i = 0; i < text.length(); i++) {
      char ch = text.charAt(i);
      if (ch != '\r' && ch != '\n') continue;
      lines.add(text.substring(start, i));
      if (ch == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
      start = i + 1;
    }
    if (start < text.length()) lines.add(text.substring(start));
    return Collections.unmodifiableList(lines);
  }

  // Keep a live sequence. In particular, appending to a StringBuilder can
  // make additional characters available after an earlier EOF.
  public static Reader of(CharSequence source) {
    if (source == null) throw new NullPointerException();
    return new Reader() {
      private boolean closed;
      private int position;
      private int saved;

      private void ensureOpen() throws IOException {
        if (closed) throw new IOException("Stream closed");
      }

      public int read() throws IOException {
        ensureOpen();
        return position < source.length() ? source.charAt(position++) : -1;
      }

      public int read(char[] target, int offset, int length) throws IOException {
        ensureOpen();
        validateBufferBounds(target, offset, length);
        if (length == 0) return 0;
        int count = Math.min(length, source.length() - position);
        if (count <= 0) return -1;
        source.getChars(position, position + count, target, offset);
        position += count;
        return count;
      }

      public String readAllAsString() throws IOException {
        ensureOpen();
        String remaining = source.subSequence(position, source.length()).toString();
        position += remaining.length();
        return remaining;
      }

      public List<String> readAllLines() throws IOException {
        return linesOf(readAllAsString());
      }

      public long skip(long count) throws IOException {
        ensureOpen();
        int available = source.length() - position;
        if (available <= 0) return 0;
        long skipped = Math.max(-position, Math.min(count, available));
        position += (int) skipped;
        return skipped;
      }

      public boolean ready() throws IOException {
        ensureOpen();
        return true;
      }

      public boolean markSupported() { return true; }

      public void mark(int readAheadLimit) throws IOException {
        if (readAheadLimit < 0) throw new IllegalArgumentException("Read-ahead limit < 0");
        ensureOpen();
        saved = position;
      }

      public void reset() throws IOException {
        ensureOpen();
        position = saved;
      }

      public void close() { closed = true; }
    };
  }

  private static void validateBufferBounds(char[] cbuf, int off, int len) {
    if (cbuf == null) {
      throw new NullPointerException();
    }
    if (off < 0 || len < 0 || len > cbuf.length - off) {
      throw new IndexOutOfBoundsException();
    }
  }
}
