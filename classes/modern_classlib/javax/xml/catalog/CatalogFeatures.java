package javax.xml.catalog;

import java.net.URI;
import java.util.EnumMap;
import java.util.Objects;

public class CatalogFeatures {
  public enum Feature {
    FILES("files", null), PREFER("prefer", "public"), DEFER("defer", "true"), RESOLVE("resolve", "strict");
    private final String property, defaultValue;

    Feature(String property, String value) {
      this.property = "javax.xml.catalog." + property;
      this.defaultValue = value;
    }
    public String getPropertyName() { return property; }
    public String defaultValue() { return defaultValue; }

    String validate(String value) {
      Objects.requireNonNull(value);
      switch (this) {
        case FILES:
          for (String path : value.split(";", -1)) {
            URI uri = URI.create(path.trim());
            if (!uri.isAbsolute()) throw new IllegalArgumentException("Relative catalog path: " + path);
            try {
              uri.toURL();
            } catch (java.net.MalformedURLException e) { throw new IllegalArgumentException(value, e); }
          }
          break;
        case DEFER:
          if (!"true".equals(value) && !"false".equals(value)) throw new IllegalArgumentException(value);
          break;
        case PREFER:
          if (!"system".equals(value) && !"public".equals(value)) throw new IllegalArgumentException(value);
          break;
        case RESOLVE:
          CatalogResolver.NotFoundAction.getType(value);
          break;
      }
      return value;
    }
  }

  private final EnumMap<Feature, String> values = new EnumMap<>(Feature.class);
  private CatalogFeatures(Builder builder) {
    for (Feature feature : Feature.values()) {
      String value = builder.values.get(feature);
      if (value == null && feature != Feature.PREFER) value = System.getProperty(feature.getPropertyName());
      values.put(feature, value == null ? feature.defaultValue() : feature.validate(value));
    }
  }

  public static CatalogFeatures defaults() { return builder().build(); }
  public String get(Feature feature) { return values.get(Objects.requireNonNull(feature)); }
  public static Builder builder() { return new Builder(); }

  public static class Builder {
    private final EnumMap<Feature, String> values = new EnumMap<>(Feature.class);
    private Builder() {}
    public Builder with(Feature key, String value) {
      values.put(key, key.validate(value));
      return this;
    }
    public CatalogFeatures build() { return new CatalogFeatures(this); }
  }
}
