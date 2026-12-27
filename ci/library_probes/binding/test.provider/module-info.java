module test.provider {
    requires test.api;
    provides test.spi.Count with test.impl.Counter;
}
