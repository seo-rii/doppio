package probe.impl;

import probe.spi.Greeting;

public final class Hello implements Greeting {
    public String greet() { return "bound"; }
}
