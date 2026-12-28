package java.lang;

import java.io.IOException;
import java.util.Map;
import java.util.List;
import java.util.ArrayList;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ProcessBuilder.Redirect;

/** Check unsupported options before opening any redirection targets. */
final class ProcessImpl {
  private ProcessImpl() {}

  static Redirect discard() {
    return Redirect.to(new File(File.separatorChar == '/' ? "/dev/null" : "NUL"));
  }

  private static void pump(InputStream in, OutputStream out) {
    Thread worker = new Thread(() -> {
      try (InputStream source = in; OutputStream destination = out) {
        byte[] buffer = new byte[8192];
        int n;
        while ((n = source.read(buffer)) >= 0) {
          if (destination != null) destination.write(buffer,0,n);
        }
      } catch (IOException closed) {
        // An early downstream exit closes both ends of this pipe.
      }
    }, "Process pipe");
    worker.setDaemon(true);
    worker.start();
  }

  static List<Process> startPipeline(List<ProcessBuilder> builders) throws IOException {
    List<Process> children = new ArrayList<>();
    UNIXProcess previous = null;
    try {
      for (int i = 0; i < builders.size(); i++) {
        ProcessBuilder builder = builders.get(i);
        if (i > 0 && builder.redirectInput() != Redirect.PIPE ||
            i + 1 < builders.size() && builder.redirectOutput() != Redirect.PIPE)
          throw new IllegalArgumentException("Intermediate streams must be pipes");
        UNIXProcess child = (UNIXProcess)builder.start();
        children.add(child);
        if (previous != null) pump(previous.takeOutput(),child.takeInput());
        previous = child;
      }
      return children;
    } catch (Throwable failure) {
      for (Process child : children) child.destroyForcibly();
      boolean interrupted = false;
      for (Process child : children) {
        for (;;) {
          try { child.waitFor(); break; }
          catch (InterruptedException e) { interrupted = true; }
        }
      }
      if (interrupted) Thread.currentThread().interrupt();
      throw failure;
    }
  }

  static Process start(String[] command, Map<String, String> environment, String directory,
                       ProcessBuilder.Redirect[] redirects, boolean merge) throws IOException {
    if (directory != null || merge || (environment != null && !environment.isEmpty())) {
      throw new IOException("Doppio requires the host working directory, empty environment and separate pipes");
    }
    if (redirects != null) {
      for (int i = 0; i < redirects.length; i++) {
        if (redirects[i] != Redirect.PIPE && !(i != 0 && redirects[i] == Redirect.DISCARD))
          throw new IOException("Unsupported redirect");
      }
    }
    UNIXProcess child = new UNIXProcess(command);
    if (redirects != null) {
      if (redirects[1] == Redirect.DISCARD) pump(child.takeOutput(),null);
      if (redirects[2] == Redirect.DISCARD) pump(child.takeError(),null);
    }
    return child;
  }
}
