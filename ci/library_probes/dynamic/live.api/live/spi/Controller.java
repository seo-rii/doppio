package live.spi;

import java.util.ServiceLoader;

public interface Controller {
  static Controller find() {
    return ServiceLoader.load(ModuleLayer.boot(), Controller.class).iterator().next();
  }
  Module exportTo(Module recipient);
  Module openTo(Module recipient);
}
