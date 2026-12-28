package java.lang;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Stream;

/** One host-owned child, three pipes and one daemon to publish the exit. */
final class UNIXProcess extends Process {
  private static final List<ProcessHandle> live = new ArrayList<>();
  private InputStream stdout = new PipeInput(false);
  private InputStream stderr = new PipeInput(true);
  private OutputStream stdin = new PipeOutput();
  private final CompletableFuture<Process> completion = new CompletableFuture<>();
  private final Handle handle;
  private volatile int status = -1;

  private native int forkAndExec(String[] command) throws IOException;
  private native int waitForProcessExit();
  private native boolean destroyProcess(boolean force);
  private native int readPipe(boolean error, byte[] bytes, int offset, int length) throws IOException;
  private native int availablePipe(boolean error) throws IOException;
  private native void writePipe(byte[] bytes, int offset, int length) throws IOException;
  private native void closePipe(int pipe) throws IOException;

  UNIXProcess(String[] command) throws IOException {
    int pid = forkAndExec(command);
    handle = new Handle(pid, command);
    synchronized (live) { live.add(handle); }
    try {
      Thread reaper = new Thread(this::reap, "Process reaper");
      reaper.setDaemon(true);
      reaper.start();
    } catch (Throwable failure) {
      synchronized (live) { live.remove(handle); }
      destroyProcess(true);
      throw failure;
    }
  }

  static ProcessHandle[] childrenSnapshot() {
    synchronized (live) { return live.toArray(new ProcessHandle[0]); }
  }

  private void reap() {
    int code = waitForProcessExit();
    synchronized (this) {
      synchronized (live) {
        live.remove(handle);
        status = code;
      }
      notifyAll();
    }
    completion.complete(this);
  }

  public synchronized int waitFor() throws InterruptedException {
    while (status < 0) wait();
    return status;
  }

  public int exitValue() {
    int code = status;
    if (code < 0) throw new IllegalThreadStateException("Process is still running");
    return code;
  }

  public boolean isAlive() { return status < 0; }
  public boolean supportsNormalTermination() { return true; }
  public ProcessHandle toHandle() { return handle; }
  public CompletableFuture<Process> onExit() { return completion.thenApply(p -> p); }
  public void destroy() { destroyProcess(false); }
  public Process destroyForcibly() { destroyProcess(true); return this; }
  private static final InputStream EMPTY = new InputStream() {
    public int read() { return -1; }
  };
  private static final OutputStream CLOSED = new OutputStream() {
    public void write(int b) throws IOException { throw new IOException("Stream closed"); }
  };
  InputStream takeOutput() { InputStream pipe = stdout; stdout = EMPTY; return pipe; }
  InputStream takeError() { InputStream pipe = stderr; stderr = EMPTY; return pipe; }
  OutputStream takeInput() { OutputStream pipe = stdin; stdin = CLOSED; return pipe; }

  public InputStream getInputStream() { return stdout; }
  public InputStream getErrorStream() { return stderr; }
  public OutputStream getOutputStream() { return stdin; }

  final class Handle implements ProcessHandle, ProcessHandle.Info {
    private final int id;
    private final String[] command;
    private final Instant start = Instant.now();

    Handle(int id, String[] command) {
      this.id = id;
      this.command = command.clone();
    }

    public long pid() { return id; }
    public boolean isAlive() { return UNIXProcess.this.isAlive(); }
    public boolean supportsNormalTermination() { return true; }
    public boolean destroy() { return destroyProcess(false); }
    public boolean destroyForcibly() { return destroyProcess(true); }
    public ProcessHandle.Info info() { return this; }
    public CompletableFuture<ProcessHandle> onExit() { return completion.thenApply(p -> this); }
    public int compareTo(ProcessHandle other) { return Long.compare(pid(), other.pid()); }
    public int hashCode() { return id; }
    public String toString() { return Integer.toString(id); }
    public Optional<ProcessHandle> parent() { return isAlive() ? Optional.of(ProcessHandle.current()) : Optional.empty(); }
    public Stream<ProcessHandle> children() { return Stream.empty(); }
    public Stream<ProcessHandle> descendants() { return Stream.empty(); }
    public Optional<String> command() { return Optional.of(command[0]); }
    public Optional<String[]> arguments() { return Optional.of(Arrays.copyOfRange(command, 1, command.length)); }
    public Optional<String> commandLine() { return Optional.empty(); }
    public Optional<Instant> startInstant() { return Optional.of(start); }
    public Optional<Duration> totalCpuDuration() { return Optional.empty(); }
    public Optional<String> user() { return Optional.empty(); }
  }

  private final class PipeInput extends InputStream {
    private final boolean error;
    PipeInput(boolean error) { this.error = error; }
    public int read() throws IOException {
      byte[] b = new byte[1];
      return read(b, 0, 1) < 0 ? -1 : b[0] & 255;
    }
    public synchronized int read(byte[] b, int off, int len) throws IOException {
      if (off < 0 || len < 0 || off > b.length - len) throw new IndexOutOfBoundsException();
      return len == 0 ? 0 : readPipe(error, b, off, len);
    }
    public int available() throws IOException { return availablePipe(error); }
    public void close() throws IOException { closePipe(error ? 2 : 1); }
  }

  private final class PipeOutput extends OutputStream {
    public void write(int b) throws IOException { write(new byte[] {(byte)b}, 0, 1); }
    public synchronized void write(byte[] b, int off, int len) throws IOException {
      if (off < 0 || len < 0 || off > b.length - len) throw new IndexOutOfBoundsException();
      if (len > 0) writePipe(b, off, len);
    }
    public void close() throws IOException { closePipe(0); }
  }
}
