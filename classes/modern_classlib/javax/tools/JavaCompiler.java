package javax.tools;

import java.io.Writer;
import java.nio.charset.Charset;
import java.util.Locale;
import java.util.concurrent.Callable;
import javax.annotation.processing.Processor;

public interface JavaCompiler extends Tool, OptionChecker {
  CompilationTask getTask(Writer out, JavaFileManager manager, DiagnosticListener<? super JavaFileObject> listener,
      Iterable<String> options, Iterable<String> classes, Iterable<? extends JavaFileObject> units);

  StandardJavaFileManager getStandardFileManager(
      DiagnosticListener<? super JavaFileObject> listener, Locale locale, Charset charset);

  interface CompilationTask extends Callable<Boolean> {
    void addModules(Iterable<String> moduleNames);
    void setProcessors(Iterable<? extends Processor> processors);
    void setLocale(Locale locale);
    @Override Boolean call();
  }
}
