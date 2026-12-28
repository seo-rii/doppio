package java.security;

import java.io.*;
import java.security.KeyStore.*;
import java.security.cert.CertificateException;
import java.util.Objects;
import javax.security.auth.callback.*;

final class DoppioStores {
  private DoppioStores() {}

  static void checkInitialized(boolean initialized) throws KeyStoreException {
    if (!initialized) throw new KeyStoreException("Uninitialized keystore");
  }

  // Give each provider a fresh stream. A failed password must not cause a
  // retry with a different format.
  private static KeyStore identify(File file) throws IOException, KeyStoreException {
    if (!file.isFile()) throw new IllegalArgumentException("Not a regular file: " + file);
    for (Provider p : Security.getProviders()) {
      for (Provider.Service s : p.getServices()) {
        if (!s.getType().equalsIgnoreCase("KeyStore")) continue;
        try (InputStream input = new BufferedInputStream(new FileInputStream(file))) {
          Object spi = s.newInstance(null);
          if (spi instanceof KeyStoreSpi && ((KeyStoreSpi)spi).engineProbe(input))
            return new KeyStore((KeyStoreSpi)spi,p,s.getAlgorithm());
        } catch (NoSuchAlgorithmException | IOException unavailable) {
          // Providers may decline an unsupported encoding with IOException.
        }
      }
    }
    // The original SDK lacks engineProbe. Recognize its containers and
    // leave validation and integrity checks to the provider.
    try (DataInputStream input = new DataInputStream(new FileInputStream(file))) {
      int magic = input.readInt();
      if (magic == 0xfeedfeed) return KeyStore.getInstance("JKS");
      if (magic == 0xcececece) return KeyStore.getInstance("JCEKS");
      if ((magic >>> 24) == 0x30) return KeyStore.getInstance("PKCS12");
    } catch (EOFException tooShort) {
      throw new KeyStoreException("Unrecognized keystore format",tooShort);
    }
    throw new KeyStoreException("Unrecognized keystore format");
  }

  static KeyStore getInstance(File file, char[] password)
      throws KeyStoreException, IOException, NoSuchAlgorithmException, CertificateException {
    KeyStore store = identify(file);
    try (InputStream input = new FileInputStream(file)) { store.load(input,password); }
    return store;
  }

  static KeyStore getInstance(File file, LoadStoreParameter parameter)
      throws KeyStoreException, IOException, NoSuchAlgorithmException, CertificateException {
    ProtectionParameter protection = parameter == null ? null : parameter.getProtectionParameter();
    if (protection == null || protection instanceof PasswordProtection)
      return getInstance(file,protection == null ? null : ((PasswordProtection)protection).getPassword());
    if (!(protection instanceof CallbackHandlerProtection)) throw new NoSuchAlgorithmException("Unsupported protection");
    PasswordCallback prompt = new PasswordCallback("Password for keystore " + file.getName(),false);
    try {
      ((CallbackHandlerProtection)protection).getCallbackHandler().handle(new Callback[]{prompt});
      char[] password = prompt.getPassword();
      if (password == null) throw new NoSuchAlgorithmException("No password supplied");
      try { return getInstance(file,password); }
      finally { java.util.Arrays.fill(password,' '); }
    } catch (UnsupportedCallbackException ex) {
      throw new NoSuchAlgorithmException("Password callback not supported",ex);
    } finally { prompt.clearPassword(); }
  }

  static Builder newInstance(File file, ProtectionParameter protection) {
    Objects.requireNonNull(protection);
    if (!file.isFile() || !(protection instanceof PasswordProtection || protection instanceof CallbackHandlerProtection))
      throw new IllegalArgumentException();
    return new Builder() {
      private KeyStore value;
      private Exception failure;
      public synchronized KeyStore getKeyStore() throws KeyStoreException {
        if (failure != null) throw new KeyStoreException("Previous load failed",failure);
        if (value == null) {
          try { value = DoppioStores.getInstance(file,() -> protection); }
          catch (Exception e) { failure = e; throw new KeyStoreException(e); }
        }
        return value;
      }
      public synchronized ProtectionParameter getProtectionParameter(String alias) {
        Objects.requireNonNull(alias);
        if (value == null) throw new IllegalStateException();
        return protection;
      }
    };
  }
}
