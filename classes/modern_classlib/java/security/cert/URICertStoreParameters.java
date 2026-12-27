package java.security.cert;

import java.net.URI;
import java.util.Objects;

public final class URICertStoreParameters implements CertStoreParameters {
  private final URI uri;

  public URICertStoreParameters(URI uri) { this.uri = Objects.requireNonNull(uri); }
  public URI getURI() { return uri; }
  @Override public URICertStoreParameters clone() { return new URICertStoreParameters(uri); }
  @Override public int hashCode() { return 7 * uri.hashCode(); }
  @Override public boolean equals(Object other) {
    return other instanceof URICertStoreParameters && uri.equals(((URICertStoreParameters) other).uri);
  }
  @Override public String toString() { return "URICertStoreParameters: " + uri; }
}
