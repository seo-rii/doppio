package java.security.spec;

import java.util.Objects;

public class PSSParameterSpec implements AlgorithmParameterSpec {
  public static final int TRAILER_FIELD_BC = 1;
  @Deprecated(since = "19")
  public static final PSSParameterSpec DEFAULT = new PSSParameterSpec(20);

  private final String digest, mgf;
  private final AlgorithmParameterSpec mgfParameters;
  private final int saltLength, trailerField;

  public PSSParameterSpec(String digest, String mgf, AlgorithmParameterSpec mgfParameters,
      int saltLength, int trailerField) {
    this.digest = Objects.requireNonNull(digest, "digest algorithm is null");
    this.mgf = Objects.requireNonNull(mgf, "mask generation function algorithm is null");
    if (saltLength < 0) throw new IllegalArgumentException("negative saltLen value: " + saltLength);
    if (trailerField < 0) throw new IllegalArgumentException("negative trailerField: " + trailerField);
    this.mgfParameters = mgfParameters;
    this.saltLength = saltLength;
    this.trailerField = trailerField;
  }

  @Deprecated(since = "19")
  public PSSParameterSpec(int saltLength) {
    this("SHA-1", "MGF1", MGF1ParameterSpec.SHA1, saltLength, TRAILER_FIELD_BC);
  }

  public String getDigestAlgorithm() { return digest; }
  public String getMGFAlgorithm() { return mgf; }
  public AlgorithmParameterSpec getMGFParameters() { return mgfParameters; }
  public int getSaltLength() { return saltLength; }
  public int getTrailerField() { return trailerField; }

  @Override public String toString() {
    return "PSSParameterSpec[hashAlgorithm=" + digest + ", maskGenAlgorithm=" + mgfParameters
        + ", saltLength=" + saltLength + ", trailerField=" + trailerField + "]";
  }
}
