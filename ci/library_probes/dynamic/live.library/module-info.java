module live.library {
  requires live.api;
  provides live.spi.Controller with live.impl.Grants;
}
