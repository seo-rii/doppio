package javax.crypto;

import java.security.InvalidAlgorithmParameterException;
import java.security.InvalidKeyException;
import java.security.NoSuchAlgorithmException;
import java.security.NoSuchProviderException;
import java.security.PrivateKey;
import java.security.Provider;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.spec.AlgorithmParameterSpec;
import java.util.List;
import java.util.Objects;

/** Bind to a provider when the application supplies the key. */
public final class KEM {
  private final String algorithm;
  private final List<Provider.Service> candidates;

  private KEM(String name, Provider provider) throws NoSuchAlgorithmException {
    algorithm = name;
    candidates = DoppioServices.services("KEM", name, provider);
  }

  public String getAlgorithm() { return algorithm; }

  public static KEM getInstance(String name) throws NoSuchAlgorithmException {
    return new KEM(name, null);
  }

  public static KEM getInstance(String name, Provider provider) throws NoSuchAlgorithmException {
    return new KEM(name, provider);
  }

  public static KEM getInstance(String name, String provider) throws NoSuchAlgorithmException, NoSuchProviderException {
    return new KEM(name, provider == null ? null : DoppioServices.lookup(provider));
  }

  public static final class Encapsulated {
    private final SecretKey key;
    private final byte[] message, parameters;

    public Encapsulated(SecretKey key, byte[] encapsulation, byte[] params) {
      this.key = Objects.requireNonNull(key);
      this.message = encapsulation.clone();
      this.parameters = params == null ? null : params.clone();
    }

    public SecretKey key() { return key; }
    public byte[] encapsulation() { return message.clone(); }
    public byte[] params() { return parameters == null ? null : parameters.clone(); }
  }

  public Encapsulator newEncapsulator(PublicKey key) throws InvalidKeyException {
    return newEncapsulator(key, null);
  }

  public Encapsulator newEncapsulator(PublicKey key, SecureRandom random) throws InvalidKeyException {
    try {
      return newEncapsulator(key, null, random);
    } catch (InvalidAlgorithmParameterException ex) {
      throw new InvalidKeyException(ex);
    }
  }

  public Encapsulator newEncapsulator(PublicKey key, AlgorithmParameterSpec spec, SecureRandom random)
      throws InvalidAlgorithmParameterException, InvalidKeyException {
    InvalidKeyException rejected = null;
    InvalidAlgorithmParameterException unsupported = null;
    for (Provider.Service service : candidates) {
      try {
        Object instance = service.newInstance(null);
        if (!(instance instanceof KEMSpi)) throw new NoSuchAlgorithmException(algorithm);
        KEMSpi spi = (KEMSpi)instance;
        return new Encapsulator(service.getProvider().getName(), spi.engineNewEncapsulator(key, spec, random));
      } catch (InvalidAlgorithmParameterException ex) {
        unsupported = ex;
      } catch (InvalidKeyException ex) {
        rejected = ex;
      } catch (NoSuchAlgorithmException ex) {
        rejected = new InvalidKeyException(ex);
      }
    }
    if (unsupported != null) throw unsupported;
    throw rejected;
  }

  public static final class Encapsulator {
    private final String provider;
    private final KEMSpi.EncapsulatorSpi engine;

    private Encapsulator(String provider, KEMSpi.EncapsulatorSpi engine) {
      this.provider = provider;
      this.engine = Objects.requireNonNull(engine);
    }

    public String providerName() { return provider; }
    public int secretSize() { return engine.engineSecretSize(); }
    public int encapsulationSize() { return engine.engineEncapsulationSize(); }

    public Encapsulated encapsulate() {
      return encapsulate(0, secretSize(), "Generic");
    }

    public Encapsulated encapsulate(int from, int to, String algorithm) {
      return engine.engineEncapsulate(from, to, algorithm);
    }
  }

  public Decapsulator newDecapsulator(PrivateKey key) throws InvalidKeyException {
    try {
      return newDecapsulator(key, null);
    } catch (InvalidAlgorithmParameterException ex) {
      throw new InvalidKeyException(ex);
    }
  }

  public Decapsulator newDecapsulator(PrivateKey key, AlgorithmParameterSpec spec)
      throws InvalidAlgorithmParameterException, InvalidKeyException {
    InvalidKeyException rejected = null;
    InvalidAlgorithmParameterException unsupported = null;
    for (Provider.Service service : candidates) {
      try {
        Object instance = service.newInstance(null);
        if (!(instance instanceof KEMSpi)) throw new NoSuchAlgorithmException(algorithm);
        KEMSpi spi = (KEMSpi)instance;
        return new Decapsulator(service.getProvider().getName(), spi.engineNewDecapsulator(key, spec));
      } catch (InvalidAlgorithmParameterException ex) {
        unsupported = ex;
      } catch (InvalidKeyException ex) {
        rejected = ex;
      } catch (NoSuchAlgorithmException ex) {
        rejected = new InvalidKeyException(ex);
      }
    }
    if (unsupported != null) throw unsupported;
    throw rejected;
  }

  public static final class Decapsulator {
    private final String provider;
    private final KEMSpi.DecapsulatorSpi engine;

    private Decapsulator(String provider, KEMSpi.DecapsulatorSpi engine) {
      this.provider = provider;
      this.engine = Objects.requireNonNull(engine);
    }

    public String providerName() { return provider; }
    public int secretSize() { return engine.engineSecretSize(); }
    public int encapsulationSize() { return engine.engineEncapsulationSize(); }

    public SecretKey decapsulate(byte[] message) throws DecapsulateException {
      return decapsulate(message, 0, secretSize(), "Generic");
    }

    public SecretKey decapsulate(byte[] message, int from, int to, String algorithm) throws DecapsulateException {
      return engine.engineDecapsulate(message, from, to, algorithm);
    }
  }
}
