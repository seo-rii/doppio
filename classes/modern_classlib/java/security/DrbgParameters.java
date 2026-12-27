package java.security;

import java.util.Arrays;
import java.util.Locale;
import java.util.Objects;

/** Immutable request metadata. No entropy or generator state is held here. */
public final class DrbgParameters {
  private DrbgParameters() {}

  public enum Capability {
    PR_AND_RESEED, RESEED_ONLY, NONE;

    public boolean supportsReseeding() { return this != NONE; }
    public boolean supportsPredictionResistance() { return this == PR_AND_RESEED; }
    @Override public String toString() { return name().toLowerCase(Locale.ROOT); }
  }

  private static byte[] copy(byte[] value) { return value == null ? null : value.clone(); }
  private static int strength(int value) {
    if (value < -1) throw new IllegalArgumentException("Illegal security strength: " + value);
    return value;
  }

  public static Instantiation instantiation(int strength, Capability capability, byte[] personalization) {
    return new Instantiation(strength, capability, personalization);
  }

  public static NextBytes nextBytes(int strength, boolean predictionResistance, byte[] additionalInput) {
    return new NextBytes(strength, predictionResistance, additionalInput);
  }

  public static Reseed reseed(boolean predictionResistance, byte[] additionalInput) {
    return new Reseed(predictionResistance, additionalInput);
  }

  public static final class Instantiation implements SecureRandomParameters {
    private final int strength;
    private final Capability capability;
    private final byte[] personalization;

    private Instantiation(int bits, Capability capability, byte[] personalization) {
      strength = strength(bits);
      this.capability = Objects.requireNonNull(capability);
      this.personalization = copy(personalization);
    }

    public int getStrength() { return strength; }
    public Capability getCapability() { return capability; }
    public byte[] getPersonalizationString() { return copy(personalization); }
    @Override public String toString() {
      return strength + "," + capability + "," + Arrays.toString(personalization);
    }
  }

  public static final class NextBytes implements SecureRandomParameters {
    private final int strength;
    private final boolean predictionResistance;
    private final byte[] input;

    private NextBytes(int bits, boolean predictionResistance, byte[] input) {
      strength = strength(bits);
      this.predictionResistance = predictionResistance;
      this.input = copy(input);
    }

    public int getStrength() { return strength; }
    public boolean getPredictionResistance() { return predictionResistance; }
    public byte[] getAdditionalInput() { return copy(input); }
  }

  public static final class Reseed implements SecureRandomParameters {
    private final boolean predictionResistance;
    private final byte[] input;

    private Reseed(boolean predictionResistance, byte[] input) {
      this.predictionResistance = predictionResistance;
      this.input = copy(input);
    }

    public boolean getPredictionResistance() { return predictionResistance; }
    public byte[] getAdditionalInput() { return copy(input); }
  }
}
