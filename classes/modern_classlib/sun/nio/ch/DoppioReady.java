package sun.nio.ch;

import java.io.IOException;

/** Internal contract for channels registered with the default VM selector. */
public interface DoppioReady {
  /** Report operations that can proceed without blocking. */
  int readyOps(int interests) throws IOException;

  /** Ask selectors to recheck their interests after a change in Java state. */
  static void signal() { DoppioSelector.signal(); }
}
