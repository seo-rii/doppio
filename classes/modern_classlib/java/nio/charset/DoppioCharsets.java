package java.nio.charset;

final class DoppioCharsets {
  private DoppioCharsets() {}

  static Charset forName(String name, Charset fallback) {
    try {
      return Charset.forName(name);
    } catch (IllegalCharsetNameException | UnsupportedCharsetException badName) {
      return fallback;
    }
  }
}
