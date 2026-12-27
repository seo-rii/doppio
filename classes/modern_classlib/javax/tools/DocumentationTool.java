package javax.tools;

import java.io.Writer;
import java.nio.charset.Charset;
import java.util.Locale;
import java.util.concurrent.Callable;

public interface DocumentationTool extends Tool, OptionChecker {
  DocumentationTask getTask(Writer out, JavaFileManager manager, DiagnosticListener<? super JavaFileObject> listener,
      Class<?> doclet, Iterable<String> options, Iterable<? extends JavaFileObject> units);

  StandardJavaFileManager getStandardFileManager(
      DiagnosticListener<? super JavaFileObject> listener, Locale locale, Charset charset);

  enum Location implements JavaFileManager.Location {
    DOCUMENTATION_OUTPUT, DOCLET_PATH, TAGLET_PATH, SNIPPET_PATH;
    @Override public String getName() { return name(); }
    @Override public boolean isOutputLocation() { return this == DOCUMENTATION_OUTPUT; }
  }

  interface DocumentationTask extends Callable<Boolean> {
    void addModules(Iterable<String> moduleNames);
    void setLocale(Locale locale);
    @Override Boolean call();
  }
}
