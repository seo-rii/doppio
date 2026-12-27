package test.impl;

public final class Counter implements test.spi.Count {
    private static int next;
    private final int value = ++next;
    public int value() { return value; }
}
