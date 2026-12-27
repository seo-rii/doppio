package javax.lang.model.element;

import java.util.Locale;

public enum Modifier {
  PUBLIC, PROTECTED, PRIVATE, ABSTRACT, DEFAULT, STATIC, SEALED,
  NON_SEALED {
    @Override public String toString() { return "non-sealed"; }
  },
  FINAL, TRANSIENT, VOLATILE, SYNCHRONIZED, NATIVE, STRICTFP;

  private final String keyword = name().toLowerCase(Locale.ROOT);
  @Override public String toString() { return keyword; }
}
