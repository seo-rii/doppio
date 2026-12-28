package classes.modern_test;

import java.security.*;
import java.security.spec.AlgorithmParameterSpec;
import javax.crypto.*;

@SuppressWarnings({"deprecation", "removal"})
public class ProviderDispatch {
  public static final class Probe extends Provider {
    Probe() {
      super("Probe", 1.0, "Dispatch only");
      put("KEM.Dispatch", Kem.class.getName());
      put("KDF.Dispatch", Kdf.class.getName());
    }
  }

  public static final class Kem implements KEMSpi {
    public EncapsulatorSpi engineNewEncapsulator(PublicKey key, AlgorithmParameterSpec p, SecureRandom r) {
      return new EncapsulatorSpi() {
        public int engineSecretSize() { return 37; }
        public int engineEncapsulationSize() { return 11; }
        public KEM.Encapsulated engineEncapsulate(int from, int to, String name) {
          throw new UnsupportedOperationException(name + from + "/" + to);
        }
      };
    }
    public DecapsulatorSpi engineNewDecapsulator(PrivateKey key, AlgorithmParameterSpec p) throws InvalidKeyException {
      throw new InvalidKeyException("probe");
    }
  }

  public static final class Kdf extends KDFSpi {
    private final KDFParameters parameters;
    public Kdf(KDFParameters p) throws InvalidAlgorithmParameterException { super(p); parameters = p; }
    protected KDFParameters engineGetParameters() { return parameters; }
    protected byte[] engineDeriveData(AlgorithmParameterSpec p) throws InvalidAlgorithmParameterException {
      throw new InvalidAlgorithmParameterException("probe");
    }
    protected SecretKey engineDeriveKey(String name, AlgorithmParameterSpec p) throws NoSuchAlgorithmException {
      throw new NoSuchAlgorithmException(name);
    }
  }

  static final class Token implements PublicKey, PrivateKey, SecretKey {
    public String getAlgorithm() { return "Dispatch"; }
    public String getFormat() { return null; }
    public byte[] getEncoded() { return null; }
  }
  private static void require(boolean b) { if (!b) throw new AssertionError(); }

  public static void main(String... args) throws Exception {
    Token token = new Token();
    byte[] msg = {1}, params = {2};
    KEM.Encapsulated value = new KEM.Encapsulated(token, msg, params);
    msg[0] = 3;
    params[0] = 4;
    value.encapsulation()[0] = 5;
    value.params()[0] = 6;
    require(value.key() == token && value.encapsulation()[0] == 1 && value.params()[0] == 2);
    require(new KEM.Encapsulated(token, msg, null).params() == null);
    System.out.println("value=identity|copies|null");
    Provider provider = new Probe();
    KEM kem = KEM.getInstance("Dispatch", provider);
    KEM.Encapsulator encoder = kem.newEncapsulator(token);
    require(encoder.providerName().equals("Probe") && kem.getAlgorithm().equals("Dispatch"));
    require(encoder.secretSize() == 37 && encoder.encapsulationSize() == 11);
    try { encoder.encapsulate(); throw new AssertionError(); }
    catch (UnsupportedOperationException ex) { System.out.println("service=" + ex.getMessage()); }
    try { kem.newDecapsulator(token); throw new AssertionError(); }
    catch (InvalidKeyException expected) {}
    try { KEM.getInstance("Unknown", provider); throw new AssertionError(); }
    catch (NoSuchAlgorithmException expected) {}
    System.out.println("kem=lookup|sizes|errors");
    KDFParameters p = new KDFParameters() {};
    KDF kdf = KDF.getInstance("Dispatch", p, provider);
    require(kdf.getParameters() == p && kdf.getProviderName().equals("Probe"));
    require(kdf.getAlgorithm().equals("Dispatch"));
    AlgorithmParameterSpec request = new AlgorithmParameterSpec() {};
    try { kdf.deriveKey("test", request); throw new AssertionError(); }
    catch (NoSuchAlgorithmException expected) {}
    try { kdf.deriveData(request); throw new AssertionError(); }
    catch (InvalidAlgorithmParameterException expected) {}
    System.out.println("kdf=parameters|identity|errors");
  }
}
