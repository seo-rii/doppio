package sun.nio.ch;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.channels.spi.SelectorProvider;
import java.util.ArrayDeque;
import java.util.Objects;

/** A single bounded byte stream shared by two independently selectable ends. */
final class DoppioPipe extends Pipe {
  // Use a bounded number of pages, allocating them only as data arrives.
  // Readers free a page only after consuming all of its bytes.
  private static final int PAGE_SIZE = 4096;
  private static final int PAGE_COUNT = 16;
  private final ArrayDeque<Page> pages = new ArrayDeque<>();
  private final Source source;
  private final Sink sink;

  DoppioPipe(SelectorProvider provider) {
    source = new Source(provider);
    sink = new Sink(provider);
  }

  @Override public SourceChannel source() { return source; }
  @Override public SinkChannel sink() { return sink; }

  private static final class Page {
    final byte[] bytes = new byte[PAGE_SIZE];
    int start;
    int end;
  }

  /** Validate the entire vector before moving any positions. */
  private static final class Vector {
    final ByteBuffer[] buffers;
    final int[] lengths;
    final int offset;
    int index;
    long remaining;

    Vector(ByteBuffer[] buffers, int offset, int length, boolean reading) {
      this.buffers = buffers;
      this.offset = offset;
      this.lengths = new int[length];
      for (int i = offset; i < offset + length; i++) {
        ByteBuffer b = Objects.requireNonNull(buffers[i]);
        if (reading && b.isReadOnly()) throw new IllegalArgumentException("Read-only destination");
        lengths[i - offset] = b.remaining();
        remaining += b.remaining();
      }
    }

    void transfer(Page page, int length, boolean reading) {
      while (length > 0) {
        ByteBuffer b = buffers[offset + index];
        int size = Math.min(length, lengths[index]);
        if (reading) {
          b.put(page.bytes, page.start, size);
          page.start += size;
        } else {
          // A repeated source denotes another copy of its initial range.
          if (b.remaining() != lengths[index]) b.position(b.limit() - lengths[index]);
          b.get(page.bytes, page.end, size);
          page.end += size;
        }
        lengths[index] -= size;
        if (lengths[index] == 0) index++;
        remaining -= size;
        length -= size;
      }
    }
  }

  private void changed() {
    pages.notifyAll();
    DoppioReady.signal();
  }

  // On 21 a blocking operation runs end(false) even on a closed channel.
  private static void checkOpen(Channel channel, boolean blocking) throws ClosedChannelException {
    if (channel.isOpen()) return;
    if (blocking && "21".equals(System.getProperty("doppio.java.release"))) throw new AsynchronousCloseException();
    throw new ClosedChannelException();
  }

  private final class Source extends SourceChannel implements DoppioReady {
    private final Object readers = new Object();
    private volatile boolean blocking = true;

    Source(SelectorProvider provider) { super(provider); }

    @Override public int readyOps(int interests) {
      synchronized (pages) {
        return isOpen() && (!pages.isEmpty() || !sink.isOpen()) ? interests & SelectionKey.OP_READ : 0;
      }
    }

    @Override public int read(ByteBuffer dst) throws IOException {
      return (int) read(new ByteBuffer[]{Objects.requireNonNull(dst)}, 0, 1);
    }

    @Override public long read(ByteBuffer[] dsts) throws IOException { return read(dsts, 0, dsts.length); }

    @Override public long read(ByteBuffer[] dsts, int offset, int length) throws IOException {
      Objects.checkFromIndexSize(offset, length, dsts.length);
      synchronized (readers) {
        boolean wait = blocking;
        checkOpen(this, wait);
        long moved = 0;
        if (wait) begin();
        try {
          checkOpen(this, wait);
          Vector dst = new Vector(dsts, offset, length, true);
          long size = dst.remaining;
          if (size == 0) return 0;
          synchronized (pages) {
            while (pages.isEmpty()) {
              checkOpen(this, wait);
              if (!sink.isOpen()) return -1;
              if (!wait) return 0;
              pages.wait();
            }
            while (dst.remaining > 0 && !pages.isEmpty()) {
              Page page = pages.getFirst();
              dst.transfer(page, (int) Math.min(dst.remaining, page.end - page.start), true);
              if (page.start == page.end) pages.removeFirst();
            }
            changed();
            moved = size - dst.remaining;
            return moved;
          }
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          throw new ClosedByInterruptException();
        } finally {
          if (wait) end(moved > 0);
        }
      }
    }

    @Override protected void implConfigureBlocking(boolean value) { blocking = value; }

    @Override protected void implCloseSelectableChannel() {
      synchronized (pages) {
        pages.clear();
        changed();
      }
    }
  }

  private final class Sink extends SinkChannel implements DoppioReady {
    private final Object writers = new Object();
    private volatile boolean blocking = true;

    Sink(SelectorProvider provider) { super(provider); }

    @Override public int readyOps(int interests) {
      synchronized (pages) {
        return isOpen() && (pages.size() < PAGE_COUNT || !source.isOpen()) ? interests & SelectionKey.OP_WRITE : 0;
      }
    }

    @Override public int write(ByteBuffer src) throws IOException {
      return (int) write(new ByteBuffer[]{Objects.requireNonNull(src)}, 0, 1);
    }

    @Override public long write(ByteBuffer[] srcs) throws IOException { return write(srcs, 0, srcs.length); }

    @Override public long write(ByteBuffer[] srcs, int offset, int length) throws IOException {
      Objects.checkFromIndexSize(offset, length, srcs.length);
      synchronized (writers) {
        boolean wait = blocking;
        checkOpen(this, wait);
        long moved = 0;
        if (wait) begin();
        try {
          checkOpen(this, wait);
          Vector src = new Vector(srcs, offset, length, false);
          long size = src.remaining;
          if (size == 0) return 0;
          synchronized (pages) {
            checkOpen(this, wait);
            if (!source.isOpen()) throw new IOException("Broken pipe");
            // Append a short write only if it fits. This also keeps a write
            // of at most one page atomic when the stream is almost full.
            Page tail = pages.peekLast();
            int remainder = (int) (size % PAGE_SIZE);
            if (tail != null && remainder > 0 && tail.end + remainder <= PAGE_SIZE) {
              src.transfer(tail, remainder, false);
              changed();
            }
            while (src.remaining > 0) {
              if (!isOpen() || !source.isOpen()) {
                if (src.remaining != size) break;
                checkOpen(this, wait);
                throw new IOException("Broken pipe");
              }
              if (pages.size() == PAGE_COUNT) {
                if (!wait) break;
                pages.wait();
                continue;
              }
              Page page = new Page();
              src.transfer(page, (int) Math.min(src.remaining, PAGE_SIZE), false);
              pages.addLast(page);
              if (pages.size() == PAGE_COUNT || src.remaining == 0) changed();
            }
            moved = size - src.remaining;
            return moved;
          }
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          throw new ClosedByInterruptException();
        } finally {
          if (wait) end(moved > 0);
        }
      }
    }

    @Override protected void implConfigureBlocking(boolean value) { blocking = value; }

    @Override protected void implCloseSelectableChannel() {
      synchronized (pages) { changed(); }
    }
  }
}
