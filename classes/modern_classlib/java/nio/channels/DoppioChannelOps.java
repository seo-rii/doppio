package java.nio.channels;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.Charset;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;

final class DoppioChannelOps {
  private DoppioChannelOps() {}

  static Reader newReader(ReadableByteChannel channel, Charset charset) {
    return Channels.newReader(channel, Objects.requireNonNull(charset, "charset").newDecoder(), -1);
  }

  static Writer newWriter(WritableByteChannel channel, Charset charset) {
    return Channels.newWriter(channel, Objects.requireNonNull(charset, "charset").newEncoder(), -1);
  }

  static int interestOpsOr(SelectionKey key, int mask) {
    synchronized (key) {
      int previous = key.interestOps();
      key.interestOps(previous | mask);
      return previous;
    }
  }

  static int interestOpsAnd(SelectionKey key, int mask) {
    synchronized (key) {
      int previous = key.interestOps();
      key.interestOps(previous & mask);
      return previous;
    }
  }

  static int select(Selector selector, Consumer<SelectionKey> consumer, long timeout) throws IOException {
    if (timeout < 0) throw new IllegalArgumentException("Negative timeout");
    return dispatch(selector, Objects.requireNonNull(consumer), timeout);
  }

  static int selectNow(Selector selector, Consumer<SelectionKey> consumer) throws IOException {
    return dispatch(selector, Objects.requireNonNull(consumer), -1);
  }

  private static int dispatch(Selector selector, Consumer<SelectionKey> consumer, long timeout) throws IOException {
    synchronized (selector) {
      Set<SelectionKey> selected = selector.selectedKeys();
      synchronized (selected) {
        selected.clear();
        int count = timeout < 0 ? selector.selectNow() : selector.select(timeout);
        Set<SelectionKey> ready = new HashSet<>(selected);
        selected.clear();
        for (SelectionKey key : ready) {
          consumer.accept(key);
          if (!selector.isOpen()) throw new ClosedSelectorException();
        }
        return count;
      }
    }
  }
}
