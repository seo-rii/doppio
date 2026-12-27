package javax.security.auth.kerberos;

import java.util.Arrays;
import java.util.Objects;
import javax.crypto.SecretKey;
import javax.security.auth.DestroyFailedException;

/** A destroyable encoded value. KeyImpl owns the copied bytes and serialized form. */
public final class EncryptionKey implements SecretKey {
  private static final long serialVersionUID = 9L;
  private final KeyImpl key;

  public EncryptionKey(byte[] keyBytes, int type) {
    key = new KeyImpl(Objects.requireNonNull(keyBytes), type);
  }

  private void ensureLive() {
    if (isDestroyed()) throw new IllegalStateException("This key is no longer valid");
  }

  public int getKeyType() { ensureLive(); return key.getKeyType(); }
  @Override public byte[] getEncoded() { ensureLive(); return key.getEncoded(); }
  @Override public String getFormat() { ensureLive(); return "RAW"; }

  @Override public String getAlgorithm() {
    int type = getKeyType();
    switch (type) {
      case 0: return "none";
      case 1: return "des-cbc-crc";
      case 3: return "des-cbc-md5";
      case 16: return "des3-cbc-sha1-kd";
      case 17: return "aes128-cts-hmac-sha1-96";
      case 18: return "aes256-cts-hmac-sha1-96";
      case 19: return "aes128-cts-hmac-sha256-128";
      case 20: return "aes256-cts-hmac-sha384-192";
      case 23: return "rc4-hmac";
      default: return type < 0 ? "private" : "unknown";
    }
  }

  @Override public void destroy() throws DestroyFailedException { key.destroy(); }
  @Override public boolean isDestroyed() { return key.isDestroyed(); }

  @Override public boolean equals(Object other) {
    if (this == other) return true;
    if (!(other instanceof EncryptionKey) || isDestroyed()) return false;
    EncryptionKey that = (EncryptionKey) other;
    return !that.isDestroyed() && key.equals(that.key);
  }

  @Override public int hashCode() { return isDestroyed() ? 17 : key.hashCode(); }

  @Override public String toString() {
    if (isDestroyed()) return "Destroyed EncryptionKey";
    String prefix = "EncryptionKey: keyType=" + getKeyType() + ", ";
    byte[] bytes = getEncoded();
    try {
      if (bytes.length == 0) return prefix + "empty key";
      int combined = 0;
      for (byte value : bytes) combined |= value;
      return prefix + bytes.length + (combined == 0 ? "-byte zero key" : "-byte key");
    } finally {
      Arrays.fill(bytes, (byte) 0);
    }
  }
}
