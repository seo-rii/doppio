module mix.provider {
  requires mix.api;
  exports mix.impl to mix.api;
  opens mix.impl to mix.api;
  provides mix.spi.Calls.Product with mix.impl.Providers.Factory;
  provides mix.spi.Calls.Broken with mix.impl.Providers.Broken;
  provides mix.spi.Calls.Throws with mix.impl.Providers.Throws;
  provides mix.spi.Calls.Nulls with mix.impl.Providers.Nulls;
  provides mix.spi.Echo with mix.impl.Named;
}
