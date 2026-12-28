package javax.crypto;

import java.security.InvalidAlgorithmParameterException;
import java.security.InvalidKeyException;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.spec.AlgorithmParameterSpec;

public interface KEMSpi {
  EncapsulatorSpi engineNewEncapsulator(PublicKey key, AlgorithmParameterSpec spec, SecureRandom random)
      throws InvalidAlgorithmParameterException, InvalidKeyException;
  DecapsulatorSpi engineNewDecapsulator(PrivateKey key, AlgorithmParameterSpec spec)
      throws InvalidAlgorithmParameterException, InvalidKeyException;

  interface EncapsulatorSpi {
    KEM.Encapsulated engineEncapsulate(int from, int to, String algorithm);
    int engineSecretSize();
    int engineEncapsulationSize();
  }

  interface DecapsulatorSpi {
    SecretKey engineDecapsulate(byte[] encapsulation, int from, int to, String algorithm)
        throws DecapsulateException;
    int engineSecretSize();
    int engineEncapsulationSize();
  }
}
