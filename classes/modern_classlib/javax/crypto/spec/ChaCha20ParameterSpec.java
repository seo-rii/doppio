package javax.crypto.spec;

import java.security.spec.AlgorithmParameterSpec;
import java.util.Objects;

public final class ChaCha20ParameterSpec implements AlgorithmParameterSpec {
  private final byte[] nonce;
  private final int counter;

  public ChaCha20ParameterSpec(byte[] nonce, int counter) {
    Objects.requireNonNull(nonce, "Nonce must be non-null");
    if (nonce.length != 12) throw new IllegalArgumentException("Nonce must be 12-bytes in length");
    this.nonce = nonce.clone();
    this.counter = counter;
  }

  public byte[] getNonce() { return nonce.clone(); }
  public int getCounter() { return counter; }
}
