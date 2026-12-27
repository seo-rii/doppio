module mix.app {
  requires mix.api;
  uses mix.spi.Calls.Product;
  uses mix.spi.Calls.Broken;
  uses mix.spi.Calls.Throws;
  uses mix.spi.Calls.Nulls;
}
