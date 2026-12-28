package java.lang;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.time.Duration;
import java.util.Objects;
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

  private BufferedReader input, error;
  private BufferedWriter output;
  private Charset inputCharset, errorCharset, outputCharset;

  private static Charset nativeCharset() {
    String name = System.getProperty("native.encoding");
    return name != null && Charset.isSupported(name) ? Charset.forName(name) : Charset.defaultCharset();
  }

  public final BufferedReader inputReader() { return inputReader(nativeCharset()); }
  public final BufferedReader errorReader() { return errorReader(nativeCharset()); }
  public final BufferedWriter outputWriter() { return outputWriter(nativeCharset()); }

  public final BufferedReader inputReader(Charset charset) {
    Objects.requireNonNull(charset);
    synchronized (this) {
      if (input == null) {
        input = new BufferedReader(new InputStreamReader(getInputStream(),charset));
        inputCharset = charset;
      } else if (!inputCharset.equals(charset)) throw new IllegalStateException("Input charset already set");
      return input;
    }
  }

  public final BufferedReader errorReader(Charset charset) {
    Objects.requireNonNull(charset);
    synchronized (this) {
      if (error == null) {
        error = new BufferedReader(new InputStreamReader(getErrorStream(),charset));
        errorCharset = charset;
      } else if (!errorCharset.equals(charset)) throw new IllegalStateException("Error charset already set");
      return error;
    }
  }

  public final BufferedWriter outputWriter(Charset charset) {
    Objects.requireNonNull(charset);
    synchronized (this) {
      if (output == null) {
        output = new BufferedWriter(new OutputStreamWriter(getOutputStream(),charset));
        outputCharset = charset;
      } else if (!outputCharset.equals(charset)) throw new IllegalStateException("Output charset already set");
      return output;
    }
  }

  public boolean waitFor(Duration timeout) throws InterruptedException {
    long nanos;
    try { nanos = timeout.toNanos(); }
    catch (ArithmeticException overflow) { nanos = timeout.isNegative() ? Long.MIN_VALUE : Long.MAX_VALUE; }
    return waitFor(nanos, TimeUnit.NANOSECONDS);
  }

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
