package java.lang;

import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/** Common Process surface for the retained ProcessBuilder and modern handle APIs. */
public abstract class Process {
  public abstract OutputStream getOutputStream();
  public abstract InputStream getInputStream();
  public abstract InputStream getErrorStream();
  public abstract int waitFor() throws InterruptedException;
  public abstract int exitValue();
  public abstract void destroy();

  public boolean waitFor(long timeout, TimeUnit unit) throws InterruptedException {
    long start = System.nanoTime(), nanos = unit.toNanos(timeout);
    while (isAlive()) {
      long elapsed = System.nanoTime() - start;
      if (nanos <= elapsed) return false;
      TimeUnit.NANOSECONDS.sleep(Math.min(nanos - elapsed, 10000000L));
    }
    return true;
  }

  public boolean isAlive() {
    try {
      exitValue();
      return false;
    } catch (IllegalThreadStateException running) {
      return true;
    }
  }

  public Process destroyForcibly() {
    destroy();
    return this;
  }

  public boolean supportsNormalTermination() { throw new UnsupportedOperationException(); }
  public ProcessHandle toHandle() { throw new UnsupportedOperationException(); }
  public long pid() { return toHandle().pid(); }
  public ProcessHandle.Info info() { return toHandle().info(); }
  public Stream<ProcessHandle> children() { return toHandle().children(); }
  public Stream<ProcessHandle> descendants() { return toHandle().descendants(); }

  public CompletableFuture<Process> onExit() {
    CompletableFuture<Process> done = new CompletableFuture<>();
    Thread watcher = new Thread(() -> {
      try {
        waitFor();
        done.complete(this);
      } catch (Throwable failure) {
        done.completeExceptionally(failure);
      }
    }, "Process exit");
    watcher.setDaemon(true);
    watcher.start();
    return done;
  }
}
