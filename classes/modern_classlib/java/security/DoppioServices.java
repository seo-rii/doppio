package java.security;

import java.util.*;
import java.util.stream.*;

final class DoppioServices {
  private DoppioServices() {}

  static Stream<Permission> elementsAsStream(PermissionCollection permissions) {
    return StreamSupport.stream(Spliterators.spliteratorUnknownSize(
        permissions.elements().asIterator(),Spliterator.NONNULL),false);
  }

  static double version(String version) {
    Objects.requireNonNull(version);
    int end = 0, dots = 0;
    for (; end < version.length(); end++) {
      char ch = version.charAt(end);
      if (ch == '.' && ++dots < 2) continue;
      if (ch < '0' || ch > '9') break;
    }
    try { return Double.parseDouble(version.substring(0,end)); }
    catch (NumberFormatException e) { return 0.0; }
  }

  static String versionText(String text, double value) { return text != null ? text : Double.toString(value); }

  private static void requireParams(SecureRandomParameters params) {
    if (params == null) throw new IllegalArgumentException("params cannot be null");
  }
  static SecureRandomParameters getParameters(SecureRandomSpi spi) { return spi.engineGetParameters(); }
  static void nextBytes(SecureRandomSpi spi, byte[] bytes, SecureRandomParameters params) {
    requireParams(params);
    Objects.requireNonNull(bytes);
    synchronized (spi) { spi.engineNextBytes(bytes,params); }
  }
  static void reseed(SecureRandomSpi spi) {
    synchronized (spi) { spi.engineReseed(null); }
  }
  static void reseed(SecureRandomSpi spi, SecureRandomParameters params) {
    requireParams(params);
    synchronized (spi) { spi.engineReseed(params); }
  }

  private static final class Selected extends SecureRandom {
    private final String name;
    Selected(SecureRandomSpi spi, Provider provider, String name) {
      super(spi,provider);
      this.name = name;
    }
    public String getAlgorithm() { return name; }
  }

  static SecureRandom getInstance(String name, SecureRandomParameters params, Provider provider)
      throws NoSuchAlgorithmException {
    Objects.requireNonNull(name);
    requireParams(params);
    if (provider == null) throw new IllegalArgumentException("missing provider");
    Provider.Service service = provider.getService("SecureRandom",name);
    if (service == null) throw new NoSuchAlgorithmException(name);
    try {
      // The retained Provider.Service table predates the parameterized
      // SecureRandom SPI. Never discard requested parameters.
      SecureRandomSpi spi;
      try {
        spi = (SecureRandomSpi)service.newInstance(params);
      } catch (NoSuchAlgorithmException legacy) {
        if (!(legacy.getCause() instanceof InvalidParameterException) ||
            service.getClass() != Provider.Service.class) throw legacy;
        Class<?> impl = Class.forName(service.getClassName(),false,provider.getClass().getClassLoader());
        spi = impl.asSubclass(SecureRandomSpi.class).getConstructor(SecureRandomParameters.class).newInstance(params);
      }
      return new Selected(Objects.requireNonNull(spi),provider,name);
    } catch (ReflectiveOperationException | ClassCastException ex) {
      throw new NoSuchAlgorithmException(name,ex);
    }
  }

  static SecureRandom getInstance(String name, SecureRandomParameters params, String provider)
      throws NoSuchAlgorithmException, NoSuchProviderException {
    Objects.requireNonNull(name);
    requireParams(params);
    if (provider == null || provider.isEmpty()) throw new IllegalArgumentException("missing provider");
    Provider selected = Security.getProvider(provider);
    if (selected == null) throw new NoSuchProviderException(provider);
    return getInstance(name,params,selected);
  }

  static SecureRandom getInstance(String name, SecureRandomParameters params) throws NoSuchAlgorithmException {
    Objects.requireNonNull(name);
    requireParams(params);
    NoSuchAlgorithmException error = new NoSuchAlgorithmException(name);
    for (Provider p : Security.getProviders()) {
      if (p.getService("SecureRandom",name) == null) continue;
      try { return getInstance(name,params,p); }
      catch (NoSuchAlgorithmException failure) { error = failure; }
    }
    throw error;
  }
}
