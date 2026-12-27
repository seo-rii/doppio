package test.bridge;

import java.util.ServiceConfigurationError;
import java.util.ServiceLoader;
import test.spi.Count;

public final class Bridge {
    public static void check() {
        try {
            ServiceLoader.load(ModuleLayer.boot(), Count.class);
            throw new AssertionError("missing uses accepted");
        } catch (ServiceConfigurationError expected) {}
    }
}
