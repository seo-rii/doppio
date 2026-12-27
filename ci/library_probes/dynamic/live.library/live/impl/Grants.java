package live.impl;

import live.spi.Controller;

public final class Grants implements Controller {
  public Module exportTo(Module recipient) {
    return Grants.class.getModule().addExports("live.hidden", recipient);
  }
  public Module openTo(Module recipient) {
    return Grants.class.getModule().addOpens("live.hidden", recipient);
  }
}
