package legacy.spi;

import java.util.ServiceLoader;

public class Run {
  public static int read() {
    return ServiceLoader.load(ModuleLayer.boot(), Greeter.class).iterator().next().value();
  }

  public static void main(String[] args) {
    Module mod = Run.class.getModule();
    if (!mod.getDescriptor().isAutomatic() || !mod.getName().equals("legacy.contract") ||
        !mod.getDescriptor().mainClass().orElseThrow().equals("legacy.spi.Run") || read() != 73) {
      throw new AssertionError();
    }
    System.out.println("MODULES|automatic-root|service|manifest-main");
  }
}
