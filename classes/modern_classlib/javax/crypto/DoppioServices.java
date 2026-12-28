package javax.crypto;

import java.security.NoSuchAlgorithmException;
import java.security.NoSuchProviderException;
import java.security.Provider;
import java.security.Security;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

final class DoppioServices {
  private DoppioServices() {}

  static Provider lookup(String name) throws NoSuchProviderException {
    Objects.requireNonNull(name);
    if (name.isEmpty()) throw new IllegalArgumentException("missing provider");
    Provider provider = Security.getProvider(name);
    if (provider == null) throw new NoSuchProviderException(name);
    return provider;
  }

  static List<Provider.Service> services(String type, String algorithm, Provider provider)
      throws NoSuchAlgorithmException {
    Objects.requireNonNull(algorithm);
    List<Provider.Service> result = new ArrayList<>();
    for (Provider p : provider == null ? Security.getProviders() : new Provider[] {provider}) {
      Provider.Service service = p.getService(type, algorithm);
      if (service != null) result.add(service);
    }
    if (result.isEmpty()) throw new NoSuchAlgorithmException(algorithm + " " + type + " not available");
    return result;
  }
}
