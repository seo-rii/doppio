package java.lang;

import java.io.IOException;
import java.util.Map;

/** Check unsupported options before opening any redirection targets. */
final class ProcessImpl {
  private ProcessImpl() {}

  static Process start(String[] command, Map<String, String> environment, String directory,
                       ProcessBuilder.Redirect[] redirects, boolean merge) throws IOException {
    if (directory != null || merge || (environment != null && !environment.isEmpty())) {
      throw new IOException("Doppio requires the host working directory, empty environment and separate pipes");
    }
    if (redirects != null) {
      for (ProcessBuilder.Redirect redirect : redirects) {
        if (redirect != ProcessBuilder.Redirect.PIPE) throw new IOException("Doppio supports PIPE only");
      }
    }
    return new UNIXProcess(command);
  }
}
