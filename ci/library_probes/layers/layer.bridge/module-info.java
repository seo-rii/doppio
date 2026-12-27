module layer.bridge {
  requires host.app;
  requires transitive layer.api;
  exports layer.entry to host.app;
  uses host.spi.Tone;
}
