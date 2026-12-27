package java.util.spi;

import java.io.PrintStream;
import java.io.PrintWriter;
import java.util.Objects;
import java.util.Optional;
import java.util.ServiceLoader;

public interface ToolProvider {
    String name();

    default Optional<String> description() {
        return Optional.empty();
    }

    int run(PrintWriter out, PrintWriter err, String... args);

    default int run(PrintStream out, PrintStream err, String... args) {
        PrintWriter stdout = new PrintWriter(out);
        PrintWriter stderr = new PrintWriter(err);
        for (String arg : args) Objects.requireNonNull(arg);
        try {
            return run(stdout, stderr, args);
        } finally {
            stdout.flush();
            stderr.flush();
        }
    }

    static Optional<ToolProvider> findFirst(String name) {
        Objects.requireNonNull(name);
        for (ToolProvider provider : ServiceLoader.load(ToolProvider.class, ClassLoader.getSystemClassLoader())) {
            if (name.equals(provider.name())) return Optional.of(provider);
        }
        return Optional.empty();
    }
}
