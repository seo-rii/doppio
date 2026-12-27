package javax.crypto.spec;

import java.security.spec.AlgorithmParameterSpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import javax.crypto.SecretKey;

/** Parameter descriptions only. A built request never retains mutable builder lists. */
public interface HKDFParameterSpec extends AlgorithmParameterSpec {
  static Builder ofExtract() { return new Builder(); }

  static Expand expandOnly(SecretKey prk, byte[] info, int length) {
    return new Expand(prk, info, length);
  }

  final class Builder {
    private final List<SecretKey> inputs = new ArrayList<>();
    private final List<SecretKey> salts = new ArrayList<>();

    private Builder() {}

    public Builder addIKM(SecretKey key) {
      inputs.add(Objects.requireNonNull(key, "ikm must not be null"));
      return this;
    }

    public Builder addIKM(byte[] bytes) {
      Objects.requireNonNull(bytes, "ikm must not be null");
      if (bytes.length > 0) addIKM(new SecretKeySpec(bytes, "Generic"));
      return this;
    }

    public Builder addSalt(SecretKey key) {
      salts.add(Objects.requireNonNull(key, "salt must not be null"));
      return this;
    }

    public Builder addSalt(byte[] bytes) {
      Objects.requireNonNull(bytes, "salt must not be null");
      if (bytes.length > 0) addSalt(new SecretKeySpec(bytes, "Generic"));
      return this;
    }

    public Extract extractOnly() { return new Extract(inputs, salts); }

    public ExtractThenExpand thenExpand(byte[] info, int length) {
      return new ExtractThenExpand(extractOnly(), info, length);
    }
  }

  final class Extract implements HKDFParameterSpec {
    private final List<SecretKey> inputs, salts;

    private Extract(List<SecretKey> inputs, List<SecretKey> salts) {
      this.inputs = Collections.unmodifiableList(new ArrayList<>(inputs));
      this.salts = Collections.unmodifiableList(new ArrayList<>(salts));
    }

    public List<SecretKey> ikms() { return inputs; }
    public List<SecretKey> salts() { return salts; }
  }

  final class Expand implements HKDFParameterSpec {
    private final SecretKey key;
    private final byte[] info;
    private final int length;

    private Expand(SecretKey key, byte[] info, int length) {
      this.key = Objects.requireNonNull(key, "prk must not be null");
      if (length <= 0) throw new IllegalArgumentException("length must be > 0");
      this.length = length;
      this.info = info == null ? null : info.clone();
    }

    public SecretKey prk() { return key; }
    public byte[] info() { return info == null ? null : info.clone(); }
    public int length() { return length; }
  }

  final class ExtractThenExpand implements HKDFParameterSpec {
    private final Extract input;
    private final byte[] info;
    private final int length;

    private ExtractThenExpand(Extract input, byte[] info, int length) {
      this.input = input;
      if (length <= 0) throw new IllegalArgumentException("length must be > 0");
      this.length = length;
      this.info = info == null ? null : info.clone();
    }

    public List<SecretKey> ikms() { return input.ikms(); }
    public List<SecretKey> salts() { return input.salts(); }
    public byte[] info() { return info == null ? null : info.clone(); }
    public int length() { return length; }
  }
}
