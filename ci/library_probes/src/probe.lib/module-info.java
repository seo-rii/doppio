module probe.lib {
    exports probe.spi;
    exports probe.friend to probe.app;
    opens probe.vault to probe.app;
    provides probe.spi.Greeting with probe.impl.Hello;
}
