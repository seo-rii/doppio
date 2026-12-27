module mix.provider {
  requires mix.api;
  provides mix.spi.Echo with mix.impl.Named;
}
