package javax.crypto;

import java.security.InvalidAlgorithmParameterException;
import java.security.NoSuchAlgorithmException;
import java.security.NoSuchProviderException;
import java.security.Provider;
import java.security.spec.AlgorithmParameterSpec;
import java.util.Objects;

/** All operations belong to the selected JCA provider. */
public final class KDF {
  private final String algorithm;
  private final String provider;
  private final KDFSpi engine;

  private KDF(String name, Provider.Service service, KDFSpi engine) {
    this.algorithm = name;
    this.provider = service.getProvider().getName();
    this.engine = engine;
  }

  public String getAlgorithm() { return algorithm; }
  public String getProviderName() { return provider; }
  public KDFParameters getParameters() { return engine.engineGetParameters(); }

  public static KDF getInstance(String name)
      throws NoSuchAlgorithmException {
    return defaults(name, null);
  }

  public static KDF getInstance(String name, String provider)
      throws NoSuchAlgorithmException, NoSuchProviderException {
    return defaults(name, DoppioServices.lookup(provider));
  }

  public static KDF getInstance(String name, Provider provider)
      throws NoSuchAlgorithmException {
    return defaults(name, Objects.requireNonNull(provider));
  }

  public static KDF getInstance(String name, KDFParameters parameters)
      throws NoSuchAlgorithmException, InvalidAlgorithmParameterException {
    return create(name, parameters, null);
  }

  public static KDF getInstance(String name, KDFParameters parameters, String provider)
      throws NoSuchAlgorithmException, NoSuchProviderException, InvalidAlgorithmParameterException {
    return create(name, parameters, DoppioServices.lookup(provider));
  }

  public static KDF getInstance(String name, KDFParameters parameters, Provider provider)
      throws NoSuchAlgorithmException, InvalidAlgorithmParameterException {
    return create(name, parameters, Objects.requireNonNull(provider));
  }

  private static KDF defaults(String name, Provider provider) throws NoSuchAlgorithmException {
    try {
      return create(name, null, provider);
    } catch (InvalidAlgorithmParameterException e) {
      throw new NoSuchAlgorithmException(name, e);
    }
  }

  private static KDF create(String name, KDFParameters parameters, Provider provider)
      throws NoSuchAlgorithmException, InvalidAlgorithmParameterException {
    NoSuchAlgorithmException failure = null;
    for (Provider.Service service : DoppioServices.services("KDF", name, provider)) {
      try {
        Object candidate;
        if (service.getClass() == Provider.Service.class) {
          // The retained Provider.Service predates the KDF constructor contract.
          ClassLoader loader = service.getProvider().getClass().getClassLoader();
          Class<? extends KDFSpi> impl = Class.forName(service.getClassName(), false, loader).asSubclass(KDFSpi.class);
          candidate = impl.getConstructor(KDFParameters.class).newInstance(parameters);
        } else {
          candidate = service.newInstance(parameters);
        }
        if (!(candidate instanceof KDFSpi)) throw new NoSuchAlgorithmException(name);
        return new KDF(name, service, (KDFSpi)candidate);
      } catch (ReflectiveOperationException | NoSuchAlgorithmException | ClassCastException e) {
        if (e.getCause() instanceof InvalidAlgorithmParameterException)
          throw (InvalidAlgorithmParameterException)e.getCause();
        failure = new NoSuchAlgorithmException(name, e);
      }
    }
    throw failure;
  }

  public SecretKey deriveKey(String algorithm, AlgorithmParameterSpec spec)
      throws InvalidAlgorithmParameterException, NoSuchAlgorithmException {
    return engine.engineDeriveKey(Objects.requireNonNull(algorithm), Objects.requireNonNull(spec));
  }

  public byte[] deriveData(AlgorithmParameterSpec spec) throws InvalidAlgorithmParameterException {
    return engine.engineDeriveData(Objects.requireNonNull(spec));
  }
}
