module layer.provider {
  requires host.app;
  provides host.spi.Tone with layer.impl.Plugin;
}
