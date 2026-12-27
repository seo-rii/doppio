package java.security.spec;

import java.util.Arrays;
import java.util.Objects;

public abstract class EncodedKeySpec implements KeySpec {
  private final byte[] encoded;
  private final String algorithm;

  public EncodedKeySpec(byte[] encodedKey) {
    encoded = encodedKey.clone();
    algorithm = null;
  }

  protected EncodedKeySpec(byte[] encodedKey, String algorithm) {
    this.algorithm = Objects.requireNonNull(algorithm, "algorithm name may not be null");
    if (algorithm.isEmpty()) throw new IllegalArgumentException("algorithm name may not be empty");
    encoded = encodedKey.clone();
  }

  public String getAlgorithm() { return algorithm; }
  public byte[] getEncoded() { return encoded.clone(); }
  public abstract String getFormat();
  void clear() { Arrays.fill(encoded, (byte) 0); }
}
